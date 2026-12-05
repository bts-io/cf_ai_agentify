import { describe, expect, it } from "vitest";
import { USER_AGENT } from "../../src/worker/workflows/agentify-steps/config";
import {
  fetchRobotsAndSitemap,
  isAllowed,
  parseRobots,
  parseSitemap,
} from "../../src/worker/workflows/agentify-steps/robots";
import { fakeFetch } from "./fakes";
import { ORIGIN } from "./fixtures";

describe("parseRobots", () => {
  it("uses the AgentifyBot group over the * group", () => {
    const rules = parseRobots(
      ["User-agent: *", "Disallow: /", "", "User-agent: AgentifyBot", "Disallow: /private", ""].join("\n"),
    );
    expect(isAllowed(rules, "/")).toBe(true);
    expect(isAllowed(rules, "/products")).toBe(true);
    expect(isAllowed(rules, "/private/area")).toBe(false);
  });

  it("matches the user agent case-insensitively", () => {
    const rules = parseRobots("User-agent: agentifybot\nDisallow: /cart\n");
    expect(isAllowed(rules, "/cart")).toBe(false);
  });

  it("falls back to * when there is no AgentifyBot group", () => {
    const rules = parseRobots("User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /admin\n");
    expect(isAllowed(rules, "/")).toBe(true);
    expect(isAllowed(rules, "/admin/users")).toBe(false);
  });

  it("allows everything when no group applies or the file is empty", () => {
    expect(isAllowed(parseRobots("User-agent: Googlebot\nDisallow: /\n"), "/x")).toBe(true);
    expect(isAllowed(parseRobots(""), "/x")).toBe(true);
  });

  it("applies the longest match and lets Allow win a tie", () => {
    const rules = parseRobots(
      ["User-agent: *", "Disallow: /shop", "Allow: /shop/products", "Disallow: /tie", "Allow: /tie"].join(
        "\n",
      ),
    );
    expect(isAllowed(rules, "/shop/cart")).toBe(false);
    expect(isAllowed(rules, "/shop/products/1")).toBe(true);
    expect(isAllowed(rules, "/tie")).toBe(true);
  });

  it("supports * and $ patterns", () => {
    const rules = parseRobots(["User-agent: *", "Disallow: /*.pdf$", "Disallow: /search*q="].join("\n"));
    expect(isAllowed(rules, "/docs/manual.pdf")).toBe(false);
    expect(isAllowed(rules, "/docs/manual.pdf?x=1")).toBe(true);
    expect(isAllowed(rules, "/search?q=shoe")).toBe(false);
    expect(isAllowed(rules, "/search")).toBe(true);
  });

  it("treats an empty Disallow as allow all and ignores comments", () => {
    const rules = parseRobots("User-agent: * # everyone\nDisallow:\n");
    expect(isAllowed(rules, "/anything")).toBe(true);
  });

  it("collects Sitemap lines from anywhere in the file", () => {
    const rules = parseRobots(
      `Sitemap: ${ORIGIN}/sitemap-a.xml\nUser-agent: *\nDisallow:\nSitemap: ${ORIGIN}/b.xml\n`,
    );
    expect(rules.sitemaps).toEqual([`${ORIGIN}/sitemap-a.xml`, `${ORIGIN}/b.xml`]);
  });

  it("returns plain serialisable rules", () => {
    const rules = parseRobots("User-agent: *\nDisallow: /a\n");
    expect(JSON.parse(JSON.stringify(rules))).toEqual(rules);
  });
});

describe("parseSitemap", () => {
  it("keeps same-origin page URLs only", () => {
    const xml = `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>${ORIGIN}/a</loc></url>
      <url><loc> ${ORIGIN}/b </loc></url>
      <url><loc>https://evil.example/c</loc></url>
      <url><loc>http://shop.example/d</loc></url>
    </urlset>`;
    expect(parseSitemap(xml, ORIGIN)).toEqual({ urls: [`${ORIGIN}/a`, `${ORIGIN}/b`], childSitemaps: [] });
  });

  it("reports child sitemaps of an index", () => {
    const xml = `<sitemapindex><sitemap><loc>${ORIGIN}/s1.xml</loc></sitemap><sitemap><loc>https://cdn.example/s2.xml</loc></sitemap></sitemapindex>`;
    expect(parseSitemap(xml, ORIGIN)).toEqual({ urls: [], childSitemaps: [`${ORIGIN}/s1.xml`] });
  });

  it("returns empty lists for garbage", () => {
    expect(parseSitemap("<html>nope</html>", ORIGIN)).toEqual({ urls: [], childSitemaps: [] });
  });
});

describe("fetchRobotsAndSitemap", () => {
  it("sends our user agent and reads the sitemap named in robots.txt", async () => {
    const { fetch, calls } = fakeFetch({
      [`${ORIGIN}/robots.txt`]: { body: `User-agent: *\nDisallow: /admin\nSitemap: ${ORIGIN}/map.xml\n` },
      [`${ORIGIN}/map.xml`]: { body: `<urlset><url><loc>${ORIGIN}/p1</loc></url></urlset>` },
    });
    const r = await fetchRobotsAndSitemap(fetch, ORIGIN);
    expect(isAllowed(r.rules, "/admin")).toBe(false);
    expect(r.sitemapUrls).toEqual([`${ORIGIN}/p1`]);
    expect(calls[0].url).toBe(`${ORIGIN}/robots.txt`);
    expect(calls[0].headers.get("user-agent")).toBe(USER_AGENT);
    expect(USER_AGENT).toMatch(/^AgentifyBot\//);
  });

  it("treats a 404 robots.txt as allow all and tries /sitemap.xml", async () => {
    const { fetch, calls } = fakeFetch({
      [`${ORIGIN}/sitemap.xml`]: { body: `<urlset><url><loc>${ORIGIN}/x</loc></url></urlset>` },
    });
    const r = await fetchRobotsAndSitemap(fetch, ORIGIN);
    expect(isAllowed(r.rules, "/anything")).toBe(true);
    expect(r.sitemapUrls).toEqual([`${ORIGIN}/x`]);
    expect(calls.map((c) => c.url)).toContain(`${ORIGIN}/sitemap.xml`);
  });

  it("throws on a 5xx robots.txt so the step retries", async () => {
    const { fetch } = fakeFetch({ [`${ORIGIN}/robots.txt`]: { status: 503, body: "down" } });
    await expect(fetchRobotsAndSitemap(fetch, ORIGIN)).rejects.toThrow();
  });

  it("follows one sitemap index level", async () => {
    const { fetch } = fakeFetch({
      [`${ORIGIN}/sitemap.xml`]: {
        body: `<sitemapindex><sitemap><loc>${ORIGIN}/s1.xml</loc></sitemap></sitemapindex>`,
      },
      [`${ORIGIN}/s1.xml`]: { body: `<urlset><url><loc>${ORIGIN}/deep</loc></url></urlset>` },
    });
    const r = await fetchRobotsAndSitemap(fetch, ORIGIN);
    expect(r.sitemapUrls).toEqual([`${ORIGIN}/deep`]);
  });
});

describe("wildcard-leading robots rules", () => {
  it("prefixes a slash for Disallow: *?sort=", () => {
    const rules = parseRobots("User-agent: *\nDisallow: *?sort=\n");
    expect(rules.disallow).toEqual(["/*?sort="]);
    expect(isAllowed(rules, "/products?sort=price")).toBe(false);
    expect(isAllowed(rules, "/?sort=name")).toBe(false);
    expect(isAllowed(rules, "/products?q=shoe")).toBe(true);
  });
});
