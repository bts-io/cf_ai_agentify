import { USER_AGENT } from "./config";

export type RobotsRules = { allow: string[]; disallow: string[]; sitemaps: string[] };
type Group = { agents: string[]; allow: string[]; disallow: string[] };

export function parseRobots(text: string): RobotsRules {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let group: Group | undefined;
  let hasRules = false;
  for (const line of text.split(/\r\n?|\n/)) {
    const field = /^([^:]+):(.*)$/.exec(line.split("#", 1)[0]);
    if (!field) continue;
    const key = field[1].trim().toLowerCase();
    const value = field[2].trim();

    if (key === "sitemap" && value) sitemaps.push(value);
    if (key === "user-agent" && value) {
      if (!group || hasRules) {
        group = { agents: [], allow: [], disallow: [] };
        groups.push(group);
        hasRules = false;
      }
      group.agents.push(value.toLowerCase());
    }
    if (group && (key === "allow" || key === "disallow")) {
      hasRules = true;
      const v = value.startsWith("/") ? value : value.startsWith("*") ? `/${value}` : "";
      if (v) group[key].push(v);
    }
  }

  const agent = groups.some(({ agents }) => agents.includes("agentifybot")) ? "agentifybot" : "*";
  const selected = groups.filter(({ agents }) => agents.includes(agent));
  return {
    allow: selected.flatMap(({ allow }) => allow),
    disallow: selected.flatMap(({ disallow }) => disallow),
    sitemaps,
  };
}

function normaliseRuleEncoding(value: string): string {
  return value.replace(/%[\da-f]{2}|[\u0080-\u{10ffff}]/giu, (match) => {
    if (!match.startsWith("%")) return encodeURIComponent(match);
    const character = String.fromCharCode(Number.parseInt(match.slice(1), 16));
    return /[\w.~-]/.test(character) ? character : match.toUpperCase();
  });
}

function matches(path: string, pattern: string): boolean {
  const anchored = pattern.endsWith("$");
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split("*");
  const first = parts.shift() ?? "";
  if (!path.startsWith(first)) return false;
  if (parts.length === 0) return !anchored || path === first;

  const suffix = anchored ? (parts.pop() ?? "") : "";
  if (!path.endsWith(suffix)) return false;
  let position = first.length;
  const end = path.length - suffix.length;
  for (const part of parts) {
    const next = path.indexOf(part, position);
    if (next < 0) return false;
    position = next + part.length;
    if (position > end) return false;
  }
  return position <= end;
}

export function isAllowed(rules: RobotsRules, pathAndQuery: string): boolean {
  const path = normaliseRuleEncoding(pathAndQuery);
  function longest(patterns: string[]): number {
    let best = 0;
    for (const value of patterns) {
      const pattern = normaliseRuleEncoding(value);
      const length = pattern.replace(/%[\da-f]{2}/gi, "x").length;
      if (length > best && matches(path, pattern)) best = length;
    }
    return best;
  }
  return longest(rules.allow) >= longest(rules.disallow);
}

function decodeXml(value: string): string {
  const entities: Record<string, string> = { amp: "&", apos: "'", gt: ">", lt: "<", quot: '"' };
  return value.replace(/&(amp|apos|gt|lt|quot|#x[\da-f]+|#\d+);/gi, (entity, name: string) => {
    if (!name.startsWith("#")) return entities[name] ?? entity;
    const hex = name.startsWith("#x");
    const code = Number.parseInt(name.slice(hex ? 2 : 1), hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });
}

function sameOriginUrl(value: string, origin: string): string | undefined {
  const url = URL.parse(value);
  if (!url || !["http:", "https:"].includes(url.protocol)) return undefined;
  if (url.origin !== origin || url.username || url.password) return undefined;
  url.hash = "";
  return url.href.length < 2048 ? url.href : undefined;
}

export function parseSitemap(xml: string, origin: string): { urls: string[]; childSitemaps: string[] } {
  const urls: string[] = [];
  const childSitemaps: string[] = [];
  let root: "urlset" | "sitemapindex" | undefined;
  let entry: "url" | "sitemap" | undefined;
  const tokens = xml.matchAll(
    /<!--[\s\S]*?-->|<(\/?)(urlset|sitemapindex|url|sitemap)\b[^>]*>|<loc\s*>([^<]*)<\/loc\s*>/gi,
  );
  for (const [, closing, rawTag, location] of tokens) {
    const tag = rawTag?.toLowerCase();
    if (tag === "urlset" || tag === "sitemapindex") {
      if (closing) break;
      root ??= tag;
    } else if (tag === "url" || tag === "sitemap") {
      entry = closing ? undefined : tag;
    } else if (location !== undefined) {
      const href = sameOriginUrl(decodeXml(location.trim()), origin);
      if (!href) continue;
      if (root === "urlset" && entry === "url") urls.push(href);
      if (root === "sitemapindex" && entry === "sitemap") childSitemaps.push(href);
    }
  }
  return { urls, childSitemaps };
}

async function readCapped(response: Response, limit: number): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let text = "";
  let bytes = 0;
  try {
    while (bytes < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, limit - bytes);
      bytes += chunk.byteLength;
      text += decoder.decode(chunk, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    await reader.cancel();
    reader.releaseLock();
  }
}

export async function fetchRobotsAndSitemap(fetch: typeof globalThis.fetch, origin: string) {
  const init = { headers: { "user-agent": USER_AGENT }, redirect: "follow" } as const;
  const robots = await fetch(`${origin}/robots.txt`, init);
  if (!robots.ok && (robots.status < 400 || robots.status >= 500)) {
    await robots.body?.cancel();
    throw new Error("robots_unavailable");
  }
  if (!robots.ok) await robots.body?.cancel();
  const rules = parseRobots(robots.ok ? await readCapped(robots, 512 * 1024) : "");

  const sitemapUrl =
    rules.sitemaps.map((value) => sameOriginUrl(value, origin)).find(Boolean) ?? `${origin}/sitemap.xml`;
  async function readSitemap(url: string) {
    try {
      const response = await fetch(url, init);
      if (response.ok) return parseSitemap(await readCapped(response, 1024 * 1024), origin);
      await response.body?.cancel();
    } catch {
      // Sitemap discovery is optional when the site has usable robots rules.
    }
    return { urls: [], childSitemaps: [] };
  }

  const sitemap = await readSitemap(sitemapUrl);
  const child = sitemap.childSitemaps[0];
  const urls = child && child !== sitemapUrl ? (await readSitemap(child)).urls : sitemap.urls;
  return { rules, sitemapUrls: urls.slice(0, 200) };
}
