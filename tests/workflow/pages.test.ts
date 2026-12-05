import { describe, expect, it } from "vitest";
import { selectPages } from "../../src/worker/workflows/agentify-steps/pages";
import { parseRobots } from "../../src/worker/workflows/agentify-steps/robots";
import { ORIGIN } from "./fixtures";

const allowAll = parseRobots("");

describe("selectPages", () => {
  it("puts home first, then sitemap order, then links", () => {
    const pages = selectPages({
      origin: ORIGIN,
      home: `${ORIGIN}/`,
      sitemapUrls: [`${ORIGIN}/s1`, `${ORIGIN}/s2`],
      linkUrls: [`${ORIGIN}/l1`],
      rules: allowAll,
      cap: 10,
    });
    expect(pages).toEqual([`${ORIGIN}/`, `${ORIGIN}/s1`, `${ORIGIN}/s2`, `${ORIGIN}/l1`]);
  });

  it("honours robots Disallow for every candidate", () => {
    const rules = parseRobots("User-agent: AgentifyBot\nDisallow: /account\nDisallow: /cart$\n");
    const pages = selectPages({
      origin: ORIGIN,
      home: `${ORIGIN}/`,
      sitemapUrls: [`${ORIGIN}/account/orders`, `${ORIGIN}/cart`, `${ORIGIN}/cart/help`],
      linkUrls: [`${ORIGIN}/account`, `${ORIGIN}/about`],
      rules,
      cap: 10,
    });
    expect(pages).toEqual([`${ORIGIN}/`, `${ORIGIN}/cart/help`, `${ORIGIN}/about`]);
  });

  it("keeps same-origin pages only", () => {
    const pages = selectPages({
      origin: ORIGIN,
      home: `${ORIGIN}/`,
      sitemapUrls: ["https://evil.example/a", "http://shop.example/b", "https://www.shop.example/c"],
      linkUrls: ["mailto:a@shop.example", "javascript:void(0)", `${ORIGIN}/ok`],
      rules: allowAll,
      cap: 10,
    });
    expect(pages).toEqual([`${ORIGIN}/`, `${ORIGIN}/ok`]);
  });

  it("drops files that are not pages and dedupes after normalising", () => {
    const pages = selectPages({
      origin: ORIGIN,
      home: `${ORIGIN}/`,
      sitemapUrls: [`${ORIGIN}/guide.pdf`, `${ORIGIN}/logo.PNG`, `${ORIGIN}/feed.xml`, `${ORIGIN}/about/`],
      linkUrls: [`${ORIGIN}/about`, `${ORIGIN}/about#team`, `${ORIGIN}/#top`, ORIGIN],
      rules: allowAll,
      cap: 10,
    });
    expect(pages).toEqual([`${ORIGIN}/`, `${ORIGIN}/about`]);
  });

  it("never returns more than the cap, home included", () => {
    const many = Array.from({ length: 30 }, (_, i) => `${ORIGIN}/p${i}`);
    const pages = selectPages({
      origin: ORIGIN,
      home: `${ORIGIN}/`,
      sitemapUrls: many,
      linkUrls: many,
      rules: allowAll,
      cap: 10,
    });
    expect(pages).toHaveLength(10);
    expect(pages[0]).toBe(`${ORIGIN}/`);
    expect(pages[9]).toBe(`${ORIGIN}/p8`);
  });
});
