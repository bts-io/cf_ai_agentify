import { type Context, Hono } from "hono";
import { getSignedCookie, setSignedCookie } from "hono/cookie";
import { z } from "zod";
import { products } from "./products";

type ShopEnv = {
  Bindings: { DEMO_SHOP_COOKIE_SECRET?: string; CACHE?: KVNamespace; RL_DEMO?: RateLimit };
};
export const demoShop = new Hono<ShopEnv>();
const base = "/demo-shop";
const cookieName = "agentify_demo_cart";
let ephemeralSecret: string | undefined;
function secret(c: Context<ShopEnv>): string {
  if (c.env?.DEMO_SHOP_COOKIE_SECRET) return c.env.DEMO_SHOP_COOKIE_SECRET;
  // Local demos need no binding. Set the binding to keep carts across isolates.
  ephemeralSecret ??= crypto.randomUUID() + crypto.randomUUID();
  return ephemeralSecret;
}
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch] ?? ch,
  );
const money = (cents: number) => `AUD $${(cents / 100).toFixed(2)}`;
function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)} | Agentify demo shop</title><style>body{font:18px system-ui;max-width:960px;margin:auto;padding:24px;color:#17332e;background:#faf8f1}nav{display:flex;gap:24px;margin:24px 0}.banner{padding:16px;background:#ffe6aa}#product-results{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:24px}article{border:1px solid #bbc7be;padding:16px;background:white}svg{width:100%;height:120px}label{display:block;margin-top:16px}input,textarea,button{font:inherit;padding:8px;max-width:100%;box-sizing:border-box}button{cursor:pointer}table{width:100%;text-align:left}th,td{padding:12px}textarea{display:block}</style></head><body><aside class="banner" data-testid="demo-banner">Demo shop for Agentify. Nothing here is real.</aside><nav aria-label="Shop"><a href="${base}">Products</a><a href="${base}/cart">Cart</a><a href="${base}/contact">Contact</a><a href="${base}/messages">Messages</a></nav><main><h1>${escapeHtml(title)}</h1>${body}</main></body></html>`;
}
const placeholder = `<svg viewBox="0 0 180 120" role="img" aria-label="Product placeholder"><rect width="180" height="120" rx="8" fill="#e1eade"/><path d="M60 90V40h60v50zM75 40V30h30v10" fill="none" stroke="#426457" stroke-width="4"/></svg>`;
const cartSchema = z.record(z.string(), z.number().int().min(1).max(99));
async function readCart(c: Context<ShopEnv>): Promise<Record<string, number>> {
  const raw = await getSignedCookie(c, secret(c), cookieName);
  if (!raw) return {};
  try {
    const result = cartSchema.safeParse(JSON.parse(raw));
    if (!result.success) return {};
    return Object.fromEntries(
      products.filter((p) => result.data[p.slug]).map((p) => [p.slug, result.data[p.slug]]),
    );
  } catch {
    return {};
  }
}
const nativeTools = `<script>
(() => {
  if (!document.modelContext) return;
  const readPage = async (path) => {
    const response = await fetch(path, { credentials: "same-origin" });
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    const main = doc.querySelector("main");
    let text = main ? main.textContent : "";
    // Leave this script out of the answer. Kitesurf's parsed nodes have no remove(), so cut the text.
    if (main) main.querySelectorAll("script").forEach((node) => { text = text.replace(node.textContent, ""); });
    text = text.replace(/\\s+/g, " ").trim();
    return { content: [{ type: "text", text }], isError: !response.ok };
  };
  document.modelContext.registerTool({
    name: "search_products", description: "Search the demo shop products by a word in their name, category or description.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false },
    execute: async ({ query }) => readPage("/demo-shop?q=" + encodeURIComponent(query))
  });
  document.modelContext.registerTool({
    name: "get_product", description: "Read a demo shop product by slug.",
    annotations: { readOnlyHint: true },
    inputSchema: { type: "object", properties: { slug: { type: "string" } }, required: ["slug"], additionalProperties: false },
    execute: async ({ slug }) => readPage("/demo-shop/products/" + encodeURIComponent(slug))
  });
})();
</script>`;

demoShop.get("/", (c) => {
  const query = (c.req.query("q") ?? "").trim();
  const matches = products.filter((p) =>
    `${p.name} ${p.category} ${p.description}`.toLowerCase().includes(query.toLowerCase()),
  );
  return c.html(
    page(
      "Products",
      `<form id="search-form" name="search" data-testid="search-form" action="${base}" method="get"><label for="search-query">Search products</label><input id="search-query" data-testid="search-query" name="q" type="search" value="${escapeHtml(query)}"><button id="search-submit" name="search" data-testid="search-submit" type="submit">Search</button></form><p id="result-count" role="status">${matches.length} products found</p><section id="product-results" aria-label="Products">${matches.map((p) => `<article id="product-${p.slug}" data-testid="product-item" data-slug="${p.slug}">${placeholder}<h2><a href="${base}/products/${p.slug}">${p.name}</a></h2><p>${p.category}</p><p>${p.description}</p><p data-testid="product-price">${money(p.price)}</p></article>`).join("") || "<p>No products found.</p>"}</section>${nativeTools}`,
    ),
  );
});
demoShop.get("/products/:slug", (c) => {
  const product = products.find((p) => p.slug === c.req.param("slug"));
  if (!product)
    return c.html(
      page("Product not found", `<p>That product does not exist.</p><a href="${base}">Browse products</a>`),
      404,
    );
  return c.html(
    page(
      product.name,
      `<article data-testid="product-detail" data-slug="${product.slug}">${placeholder}<p>${product.description}</p><p>${product.category}</p><p>${money(product.price)}</p><form id="add-to-cart-form" name="add-to-cart" data-testid="add-to-cart-form" method="post" action="${base}/cart"><input id="product-slug" data-testid="product-slug" name="slug" type="hidden" value="${product.slug}"><label for="quantity">Quantity</label><input id="quantity" data-testid="quantity" name="quantity" type="number" min="1" max="99" value="1" required><button id="add-to-cart" data-testid="add-to-cart" name="add" type="submit">Add to cart</button></form></article>`,
    ),
  );
});
demoShop.post("/cart", async (c) => {
  const data = await c.req.parseBody();
  const result = z
    .object({
      slug: z.enum(products.map((p) => p.slug) as [string, ...string[]]),
      quantity: z.coerce.number().int().min(1).max(99),
    })
    .safeParse(data);
  if (!result.success)
    return c.html(page("Invalid cart item", "<p>Choose a product and a quantity from 1 to 99.</p>"), 400);
  c.header("Cache-Control", "no-store");
  const cart = await readCart(c);
  cart[result.data.slug] = Math.min(99, (cart[result.data.slug] ?? 0) + result.data.quantity);
  await setSignedCookie(c, cookieName, JSON.stringify(cart), secret(c), {
    path: base,
    httpOnly: true,
    sameSite: "Lax",
    secure: new URL(c.req.url).protocol === "https:",
    maxAge: 86400,
  });
  return c.redirect(`${base}/cart`, 303);
});
demoShop.get("/cart", async (c) => {
  c.header("Cache-Control", "no-store");
  const cart = await readCart(c);
  const items = products.filter((p) => cart[p.slug]);
  const total = items.reduce((sum, p) => sum + p.price * cart[p.slug], 0);
  return c.html(
    page(
      "Your cart",
      items.length
        ? `<table id="cart-items"><thead><tr><th scope="col">Product</th><th scope="col">Quantity</th><th scope="col">Subtotal</th></tr></thead><tbody>${items.map((p) => `<tr id="cart-${p.slug}" data-testid="cart-item" data-slug="${p.slug}"><td><a href="${base}/products/${p.slug}">${p.name}</a></td><td data-testid="cart-quantity">${cart[p.slug]}</td><td>${money(p.price * cart[p.slug])}</td></tr>`).join("")}</tbody></table><p id="cart-total" data-testid="cart-total">Total: ${money(total)}</p>`
        : '<p id="cart-empty" data-testid="cart-empty">Your cart is empty.</p>',
    ),
  );
});
const contactSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: z.email().max(254),
  message: z.string().trim().min(1).max(2000),
});
function contactForm(error = "") {
  return `${error ? `<p id="contact-error" role="alert">${error}</p>` : ""}<form id="contact-form" data-testid="contact-form" name="contact" action="${base}/contact" method="post"><label for="contact-name">Name</label><input id="contact-name" data-testid="contact-name" name="name" maxlength="100" required><label for="contact-email">Email</label><input id="contact-email" data-testid="contact-email" name="email" type="email" maxlength="254" required><label for="contact-message">Message</label><textarea id="contact-message" data-testid="contact-message" name="message" maxlength="2000" required></textarea><button id="contact-submit" data-testid="contact-submit" name="send" type="submit">Send message</button></form>`;
}
demoShop.get("/contact", (c) => c.html(page("Contact us", contactForm())));
/** Received contact messages are kept for a day so a tester can see that a write really ran. */
const MESSAGE_PREFIX = "demo-shop:message:";
const MESSAGE_TTL_SECONDS = 86_400;
const MESSAGE_LIST_LIMIT = 20;
const messageSchema = z.object({
  reference: z.string(),
  name: z.string(),
  message: z.string(),
  receivedAt: z.number(),
});
type ReceivedMessage = z.infer<typeof messageSchema>;
// Keys sort newest first: the prefix is followed by the time counted down from a fixed maximum.
const messageKey = (receivedAt: number, reference: string) =>
  `${MESSAGE_PREFIX}${String(9_999_999_999_999 - receivedAt).padStart(13, "0")}:${reference}`;
function newReference(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return `MSG-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase()}`;
}

demoShop.post("/contact", async (c) => {
  const result = contactSchema.safeParse(await c.req.parseBody());
  c.header("Cache-Control", "no-store");
  if (!result.success)
    return c.html(page("Contact us", contactForm("Enter a name, a valid email address and a message.")), 400);
  if (
    c.env?.RL_DEMO &&
    !(
      await c.env.RL_DEMO.limit({
        key: `demo-contact:${c.req.header("cf-connecting-ip") ?? "unknown"}`,
      })
    ).success
  )
    return c.html(page("Contact us", contactForm("Too many messages, try again in a minute.")), 429);
  const received: ReceivedMessage = {
    reference: newReference(),
    name: result.data.name,
    message: result.data.message,
    receivedAt: Date.now(),
  };
  await c.env?.CACHE?.put(messageKey(received.receivedAt, received.reference), JSON.stringify(received), {
    expirationTtl: MESSAGE_TTL_SECONDS,
  });
  return c.html(
    page(
      "Message received",
      `<p data-testid="contact-thanks">Message received. Thanks, ${escapeHtml(received.name)}. Your reference is <strong id="contact-reference" data-testid="contact-reference">${received.reference}</strong>.</p><p>This demo message is not sent anywhere. It is listed on the <a href="${base}/messages">messages page</a> for one day.</p>`,
    ),
  );
});
demoShop.get("/messages", async (c) => {
  c.header("Cache-Control", "no-store");
  const kv = c.env?.CACHE;
  const messages: ReceivedMessage[] = [];
  if (kv) {
    const { keys } = await kv.list({ prefix: MESSAGE_PREFIX, limit: MESSAGE_LIST_LIMIT });
    for (const raw of await Promise.all(keys.map((key) => kv.get(key.name)))) {
      try {
        const parsed = messageSchema.safeParse(JSON.parse(raw ?? ""));
        if (parsed.success) messages.push(parsed.data);
      } catch {}
    }
  }
  return c.html(
    page(
      "Received messages",
      messages.length
        ? `<table id="messages"><thead><tr><th scope="col">Reference</th><th scope="col">Received</th><th scope="col">Name</th><th scope="col">Message</th></tr></thead><tbody>${messages.map((m) => `<tr data-testid="message-item" data-reference="${m.reference}"><td>${m.reference}</td><td>${new Date(m.receivedAt).toISOString()}</td><td>${escapeHtml(m.name)}</td><td>${escapeHtml(m.message)}</td></tr>`).join("")}</tbody></table>`
        : '<p data-testid="messages-empty">No messages in the last day.</p>',
    ),
  );
});
