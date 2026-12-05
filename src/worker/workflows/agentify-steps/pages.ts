import { isAllowed, type RobotsRules } from "./robots";

const NON_PAGE_EXTENSION = /\.(?:pdf|jpe?g|png|gif|svg|webp|zip|mp[34]|css|js|xml|json)$/i;

export function selectPages({
  origin,
  home,
  sitemapUrls,
  linkUrls,
  rules,
  cap,
}: {
  origin: string;
  home: string;
  sitemapUrls: string[];
  linkUrls: string[];
  rules: RobotsRules;
  cap: number;
}): string[] {
  const urls = new Set<string>();
  for (const candidate of [home, ...sitemapUrls, ...linkUrls]) {
    if (urls.size >= cap) break;
    const url = URL.parse(candidate, home);
    if (!url || !["http:", "https:"].includes(url.protocol)) continue;
    if (url.origin !== origin || url.username || url.password) continue;
    if (!isAllowed(rules, url.pathname + url.search)) continue;
    url.hash = "";
    url.pathname = url.pathname.replace(/\/+$/, "") || "/";
    if (NON_PAGE_EXTENSION.test(url.pathname) || !isAllowed(rules, url.pathname + url.search)) continue;
    urls.add(url.href);
  }
  return [...urls];
}
