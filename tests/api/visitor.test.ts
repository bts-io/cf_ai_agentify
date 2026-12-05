import { SELF } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import {
  chatInstanceName,
  parseChatInstanceName,
  readVisitorId,
  VISITOR_COOKIE,
} from "../../src/worker/api/visitor";
import { clearSites } from "./helpers";

beforeEach(clearSites);

const VISITOR = "3f0c8a52-7d4e-4b1a-9c2e-5a6b7c8d9e0f";

describe("anonymous visitor cookie", () => {
  it("issues a host-only visitor cookie on the first API response", async () => {
    const res = await SELF.fetch("https://agentify.test/api/sites");

    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    const value = /^__Host-agentify_visitor=([^;]+)/.exec(cookie)?.[1];
    expect(value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(cookie).toMatch(/;\s*HttpOnly/i);
    expect(cookie).toMatch(/;\s*Secure/i);
    expect(cookie).toMatch(/;\s*SameSite=Lax/i);
    expect(cookie).toMatch(/;\s*Path=\/(?:;|$)/i);
    expect(cookie).not.toMatch(/;\s*Domain=/i);
  });

  it("gives two browsers different visitor ids", async () => {
    const first = (await SELF.fetch("https://agentify.test/api/sites")).headers.get("set-cookie");
    const second = (await SELF.fetch("https://agentify.test/api/sites")).headers.get("set-cookie");
    expect(first).not.toBe(second);
  });

  it("keeps an existing valid visitor id without setting a new cookie", async () => {
    const res = await SELF.fetch("https://agentify.test/api/sites", {
      headers: { cookie: `${VISITOR_COOKIE}=${VISITOR}` },
    });
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("replaces a malformed visitor id", async () => {
    const res = await SELF.fetch("https://agentify.test/api/sites", {
      headers: { cookie: `${VISITOR_COOKIE}=other-site.someone` },
    });
    expect(res.headers.get("set-cookie")).toContain(`${VISITOR_COOKIE}=`);
  });
});

describe("visitor helpers", () => {
  it("reads only a well formed visitor id from the cookie header", () => {
    expect(readVisitorId(new Headers({ cookie: `a=1; ${VISITOR_COOKIE}=${VISITOR}` }))).toBe(VISITOR);
    expect(readVisitorId(new Headers({ cookie: `${VISITOR_COOKIE}=nope` }))).toBeNull();
    expect(readVisitorId(new Headers())).toBeNull();
  });

  it("skips malformed cookies and returns the first valid visitor id", () => {
    const other = "0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
    const cookie = `${VISITOR_COOKIE}=nope; ${VISITOR_COOKIE}=${VISITOR}; ${VISITOR_COOKIE}=${other}`;
    expect(readVisitorId(new Headers({ cookie }))).toBe(VISITOR);
  });

  it("binds a chat instance name to one site and one visitor", () => {
    const name = chatInstanceName("shop-example-com", VISITOR);
    expect(parseChatInstanceName(name)).toEqual({ siteId: "shop-example-com", visitorId: VISITOR });
    expect(parseChatInstanceName("shop-example-com")).toBeNull();
    expect(parseChatInstanceName(`Bad.Site.${VISITOR}`)).toBeNull();
    expect(parseChatInstanceName("shop-example-com.not-a-uuid")).toBeNull();
  });
});
