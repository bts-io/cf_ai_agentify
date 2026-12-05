// Sample recipes shared by the recipe tests. Selectors match
// tests/fixtures/recipe-demo.html so a later real-browser check can reuse them.
import type { RecipeInput } from "../../src/worker/recipes/schema";

export const ORIGIN = "https://shop.example";

export const searchProducts: RecipeInput = {
  name: "search_products",
  description: "Search the shop catalogue and list matching products",
  kind: "read",
  params: {
    query: { type: "string", description: "Search terms", maxLength: 100 },
  },
  steps: [
    { action: "goto", url: "/search?q={{query}}" },
    { action: "wait_for", selector: "#results" },
    {
      action: "extract_list",
      selector: "#results .product",
      as: "products",
      fields: {
        title: { selector: ".title" },
        price: { selector: ".price" },
        url: { selector: "a", attr: "href" },
      },
      limit: 10,
    },
  ],
};

export const productDetails: RecipeInput = {
  name: "product_details",
  description: "Read the title, price and image of one product",
  kind: "read",
  params: {
    slug: { type: "string", description: "Product slug from the product URL" },
    page: {
      type: "integer",
      description: "Review page",
      required: false,
      minimum: 1,
      maximum: 50,
    },
  },
  steps: [
    { action: "goto", url: "/products/{{slug}}?page={{page}}" },
    { action: "extract_text", selector: "h1", as: "title" },
    { action: "extract_text", selector: ".price", as: "price" },
    { action: "extract_attr", selector: "img.hero", attr: "src", as: "image" },
  ],
};

export const subscribeNewsletter: RecipeInput = {
  name: "subscribe_newsletter",
  description: "Subscribe an email address to the shop newsletter",
  kind: "write",
  params: {
    email: { type: "string", description: "Email address to subscribe" },
  },
  steps: [
    { action: "goto", url: "/newsletter" },
    { action: "fill", selector: "#email", value: "{{email}}" },
    { action: "submit", selector: "form#newsletter" },
    { action: "wait_for", selector: ".thanks" },
    { action: "extract_text", selector: ".thanks", as: "message" },
  ],
};

export const addToCart: RecipeInput = {
  name: "add_to_cart",
  description: "Add a product in a chosen size to the cart",
  kind: "write",
  params: {
    slug: { type: "string", description: "Product slug" },
    size: { type: "string", description: "Size", enum: ["S", "M", "L"] },
    gift: { type: "boolean", description: "Gift wrap", required: false },
  },
  steps: [
    { action: "goto", url: "/products/{{slug}}" },
    { action: "select", selector: "#size", value: "{{size}}" },
    { action: "click", selector: "button.add-to-cart", submit: true },
    { action: "extract_text", selector: ".cart-count", as: "cart_count" },
  ],
};

/** Deep copy so a test can mutate a fixture without touching the others. */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
