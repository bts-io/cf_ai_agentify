import { env } from "cloudflare:test";
import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import { demoShop } from "../src/worker/demo-shop";
import { fakeLimiter } from "./api/helpers";

const post = (path: string, data: Record<string, string>, cookie?: string) =>
  demoShop.request(path, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: new URLSearchParams(data),
  });
const cookieOf = (response: Response) => {
  const value = response.headers.get("set-cookie");
  expect(value).toBeTruthy();
  return (value ?? "").split(";")[0];
};

describe("demo shop", () => {
  it("filters products case insensitively by name, category and description", async () => {
    const all = await (await demoShop.request("/")).text();
    expect(all.match(/data-testid="product-item"/g)).toHaveLength(12);
    const filtered = await (await demoShop.request("/?q=MUG")).text();
    expect(filtered).toContain('data-slug="stoneware-mug"');
    expect(filtered).not.toContain('data-slug="canvas-tote"');
    expect(
      (await (await demoShop.request("/?q=stationery")).text()).match(/data-testid="product-item"/g),
    ).toHaveLength(3);
    expect(await (await demoShop.request("/?q=windowsill")).text()).toContain('data-slug="clay-planter"');
    expect(await (await demoShop.request("/?q=unfindable")).text()).toContain("No products found.");
  });

  it("escapes search input", async () => {
    const html = await (await demoShop.request("/?q=%3Cimg%20onerror%3Dalert(1)%3E")).text();
    expect(html).toContain("&lt;img onerror=alert(1)&gt;");
    expect(html).not.toContain("<img onerror");
  });

  it("returns a product detail and a 404 for an unknown slug", async () => {
    const response = await demoShop.request("/products/stoneware-mug");
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('data-testid="add-to-cart-form"');
    expect((await demoShop.request("/products/missing")).status).toBe(404);
  });

  it("adds quantities through a signed cookie and shows totals", async () => {
    const response = await post("/cart", {
      slug: "stoneware-mug",
      quantity: "2",
    });
    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe("/demo-shop/cart");
    expect(response.headers.get("set-cookie")).toContain("HttpOnly");
    expect(response.headers.get("set-cookie")).toContain("Path=/demo-shop");
    const cookie = cookieOf(response);
    const html = await (await demoShop.request("/cart", { headers: { Cookie: cookie } })).text();
    expect(html).toContain("Stoneware Mug");
    expect(html).toContain('data-testid="cart-quantity">2<');
    expect(html).toContain("Total: AUD $36.00");
    const added = await post("/cart", { slug: "stoneware-mug", quantity: "1" }, cookie);
    expect(
      await (
        await demoShop.request("/cart", {
          headers: { Cookie: cookieOf(added) },
        })
      ).text(),
    ).toContain('data-testid="cart-quantity">3<');
  });

  it("ignores a tampered cookie", async () => {
    const response = await post("/cart", {
      slug: "stoneware-mug",
      quantity: "2",
    });
    const tampered = cookieOf(response).replace("stoneware", "fakeware");
    const html = await (await demoShop.request("/cart", { headers: { Cookie: tampered } })).text();
    expect(html).toContain("Your cart is empty.");
    expect(html).not.toContain('data-testid="cart-item"');
  });

  it.each(["0", "-1", "100", "1.5", "oops"])("rejects invalid quantity %s", async (quantity) => {
    expect((await post("/cart", { slug: "stoneware-mug", quantity })).status).toBe(400);
  });

  it("validates contact email on the server and saves no cookie", async () => {
    const bad = await post("/contact", {
      name: "Sam",
      email: "bad-email",
      message: "Hello",
    });
    expect(bad.status).toBe(400);
    expect(await bad.text()).toContain('role="alert"');
    const good = await post("/contact", {
      name: "<Sam>",
      email: "sam@example.com",
      message: "Hello",
    });
    expect(good.status).toBe(200);
    expect(await good.text()).toContain("Thanks, &lt;Sam&gt;");
    expect(good.headers.get("set-cookie")).toBeNull();
    expect(good.headers.get("cache-control")).toBe("no-store");
  });

  it("records a received message with a reference and lists it on the messages page", async () => {
    const shopEnv = { CACHE: env.CACHE };
    const response = await demoShop.request(
      "/contact",
      {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ name: "<Ana>", email: "ana@example.com", message: "Hi <b>there</b>" }),
      },
      shopEnv,
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Message received.");
    const reference = /data-testid="contact-reference">(MSG-[0-9A-F]{8})</.exec(html)?.[1];
    expect(reference).toBeTruthy();

    const list = await (await demoShop.request("/messages", undefined, shopEnv)).text();
    expect(list).toContain(`data-reference="${reference}"`);
    expect(list).toContain("&lt;Ana&gt;");
    expect(list).toContain("Hi &lt;b&gt;there&lt;/b&gt;");
    expect(list).not.toContain("ana@example.com");
  });

  it.each(["198.51.100.4", undefined])("limits contact writes by IP %s", async (ip) => {
    for (const allowed of [true, false]) {
      const limiter = fakeLimiter(allowed);
      const put = vi.fn().mockResolvedValue(undefined);
      const response = await demoShop.request(
        "/contact",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            ...(ip ? { "cf-connecting-ip": ip } : {}),
          },
          body: new URLSearchParams({ name: "Sam", email: "sam@example.com", message: "Hello" }),
        },
        { RL_DEMO: limiter, CACHE: { put } as unknown as KVNamespace },
      );
      expect(limiter.keys).toEqual([`demo-contact:${ip ?? "unknown"}`]);
      expect(response.status).toBe(allowed ? 200 : 429);
      expect(response.headers.get("cache-control")).toBe("no-store");
      const html = await response.text();
      if (allowed) {
        expect(put).toHaveBeenCalledOnce();
        expect(html).toContain("Message received.");
      } else {
        expect(put).not.toHaveBeenCalled();
        expect(html).toContain('role="alert">Too many messages, try again in a minute.</p>');
        expect(html).toContain('id="contact-form"');
        expect(html).not.toContain('data-testid="contact-thanks"');
      }
    }
  });

  it("shows an empty messages page without storage", async () => {
    const html = await (await demoShop.request("/messages")).text();
    expect(html).toContain("No messages in the last day.");
  });

  it("mounts under /demo-shop and serves the grid without a trailing slash", async () => {
    const app = new Hono().route("/demo-shop", demoShop);
    const response = await app.request("/demo-shop");
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain("Demo shop for Agentify. Nothing here is real.");
    expect(html.match(/<h1>/g)).toHaveLength(1);
    expect(html).toContain("document.modelContext.registerTool");
  });

  it("declares its WebMCP tools as read only and returns page text without markup or scripts", async () => {
    const html = await (await demoShop.request("/")).text();
    expect(html.match(/annotations: \{ readOnlyHint: true \}/g)).toHaveLength(2);
    // The inline script must keep its whitespace regex intact once rendered.
    expect(html).toContain('.replace(/\\s+/g, " ")');
    expect(html).toContain('querySelectorAll("script")');
    expect(html).not.toContain("node.remove()");
  });
});
