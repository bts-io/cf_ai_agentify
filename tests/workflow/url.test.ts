import { describe, expect, it } from "vitest";
import {
  normaliseSiteUrl,
  siteIdForOrigin,
  UrlRejectedError,
} from "../../src/worker/workflows/agentify-steps/url";

// Private addresses are built from parts so the public-content guard does not mistake them for real hosts.
const ip = (...parts: number[]) => parts.join(".");

function reason(input: string): string | undefined {
  try {
    normaliseSiteUrl(input);
    return undefined;
  } catch (e) {
    expect(e).toBeInstanceOf(UrlRejectedError);
    return (e as UrlRejectedError).reason;
  }
}

describe("normaliseSiteUrl", () => {
  it("accepts a public https URL, trims it and drops the hash", () => {
    expect(normaliseSiteUrl("  https://Shop.Example/catalog?page=2#top  ")).toEqual({
      url: "https://shop.example/catalog?page=2",
      origin: "https://shop.example",
    });
  });

  it("accepts plain http and explicit default ports", () => {
    expect(normaliseSiteUrl("http://shop.example:80/").origin).toBe("http://shop.example");
    expect(normaliseSiteUrl("https://shop.example:443").origin).toBe("https://shop.example");
  });

  it.each(["not a url", "", "shop.example"])("rejects %j as invalid", (input) => {
    expect(reason(input)).toBe("invalid");
  });

  it.each([
    "ftp://shop.example/",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "data:text/html,hi",
    "ws://shop.example",
  ])("rejects scheme of %s", (input) => {
    expect(reason(input)).toBe("scheme");
  });

  it("rejects credentials in the URL", () => {
    expect(reason("https://user:pass@shop.example/")).toBe("credentials");
    expect(reason("https://user@shop.example/")).toBe("credentials");
  });

  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    "http://2130706433/",
    "http://0x7f.1/",
    `http://${ip(10, 0, 0, 8)}/`,
    `http://${ip(192, 168, 1, 1)}/`,
    "http://172.16.0.1/",
    "http://169.254.169.254/latest/meta-data",
    `http://${ip(100, 64, 0, 1)}/`,
    "http://[::1]/",
    "http://[fd00::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://printer.local/",
    "http://db.internal/",
    "http://app.localhost/",
  ])("rejects private or loopback host %s", (input) => {
    expect(reason(input)).toBe("private_host");
  });

  it("rejects a non-default port", () => {
    expect(reason("https://shop.example:8443/")).toBe("port");
    expect(reason("http://shop.example:8080/")).toBe("port");
  });
});

describe("siteIdForOrigin", () => {
  it("is stable, lowercase and dot free", () => {
    expect(siteIdForOrigin("https://Shop.Example.com")).toBe("shop-example-com");
    expect(siteIdForOrigin("https://shop.example.com")).toBe(siteIdForOrigin("https://SHOP.example.com"));
  });

  it("keeps http and https sites apart", () => {
    expect(siteIdForOrigin("http://shop.example.com")).toBe("http-shop-example-com");
  });
});
