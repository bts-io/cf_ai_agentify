import { describe, expect, it } from "vitest";
import { ApiError, apiErrorMessage, createSite, getSite, listSites } from "../../src/app/lib/api";

type Call = { url: string; init?: RequestInit };

function fakeFetch(status: number, body: unknown) {
  const calls: Call[] = [];
  const fn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { fn, calls };
}

describe("createSite", () => {
  it("posts JSON to /api/sites and returns the body", async () => {
    const { fn, calls } = fakeFetch(201, {
      siteId: "a-example",
      status: "running",
      started: true,
      runId: "a-example-r1",
    });

    await expect(createSite("https://a.example", fn)).resolves.toEqual({
      siteId: "a-example",
      status: "running",
      started: true,
      runId: "a-example-r1",
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/sites");
    expect(calls[0].init?.method).toBe("POST");
    expect(new Headers(calls[0].init?.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(calls[0].init?.body))).toEqual({ url: "https://a.example" });
  });

  it("returns existing sites (200) the same way", async () => {
    const { fn } = fakeFetch(200, { siteId: "a-example", status: "ready", started: false });
    await expect(createSite("https://a.example", fn)).resolves.toMatchObject({ started: false });
  });

  it("throws ApiError with status, code and reason from the error envelope", async () => {
    const { fn } = fakeFetch(400, { error: { code: "invalid_url", reason: "port", message: "x" } });
    const err = await createSite("https://a.example:8080", fn).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: "invalid_url", reason: "port" });
  });

  it("throws ApiError code unknown when the body is not the envelope", async () => {
    const { fn } = fakeFetch(500, "<html>oops</html>");
    await expect(createSite("https://a.example", fn)).rejects.toMatchObject({ status: 500, code: "unknown" });
  });
});

describe("listSites and getSite", () => {
  it("listSites GETs /api/sites and returns the array", async () => {
    const { fn, calls } = fakeFetch(200, { sites: [{ id: "a" }] });
    await expect(listSites(fn)).resolves.toEqual([{ id: "a" }]);
    expect(calls[0].url).toBe("/api/sites");
  });

  it("getSite GETs the encoded id and returns null on 404", async () => {
    const ok = fakeFetch(200, { site: { id: "a" }, tools: [], mcpUrl: "https://h/mcp/a" });
    await expect(getSite("a", ok.fn)).resolves.toMatchObject({ mcpUrl: "https://h/mcp/a" });
    expect(ok.calls[0].url).toBe("/api/sites/a");

    const missing = fakeFetch(404, { error: { code: "not_found", message: "x" } });
    await expect(getSite("b c", missing.fn)).resolves.toBeNull();
    expect(missing.calls[0].url).toBe("/api/sites/b%20c");
  });

  it("getSite throws ApiError on other failures", async () => {
    const { fn } = fakeFetch(429, { error: { code: "rate_limited", message: "x" } });
    await expect(getSite("a", fn)).rejects.toMatchObject({ status: 429, code: "rate_limited" });
  });
});

describe("apiErrorMessage", () => {
  it.each([
    [new ApiError(400, "invalid_body"), "Enter a full website address starting with http:// or https://."],
    [
      new ApiError(400, "invalid_url", "invalid"),
      "Enter a full website address starting with http:// or https://.",
    ],
    [
      new ApiError(400, "invalid_url", "scheme"),
      "Enter a full website address starting with http:// or https://.",
    ],
    [new ApiError(400, "invalid_url", "credentials"), "Remove the sign-in details from the address."],
    [new ApiError(400, "invalid_url", "port"), "Use the site's normal address without a port number."],
    [
      new ApiError(400, "blocked_host"),
      "That address points to a private or local network, which Agentify cannot visit.",
    ],
    [new ApiError(429, "rate_limited"), "Too many requests from your network. Wait a minute and try again."],
    [
      new ApiError(409, "origin_changed"),
      "That site now answers from a different address. Submit the new address.",
    ],
    [new ApiError(502, "start_failed"), "Agentify could not start on that site. Try again in a moment."],
    [new ApiError(500, "unknown"), "Something went wrong. Try again."],
    [new TypeError("Failed to fetch"), "Something went wrong. Try again."],
  ])("%o reads %j", (err, text) => {
    expect(apiErrorMessage(err)).toBe(text);
  });
});
