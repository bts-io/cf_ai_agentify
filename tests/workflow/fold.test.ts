import { describe, expect, it } from "vitest";
import {
  foldAndGeneralise,
  foldProposals,
  generaliseFixedReads,
  paramPositions,
  returnsOnlyTitle,
  urlTemplate,
} from "../../src/worker/workflows/agentify-steps/fold";
import { parseProposals } from "../../src/worker/workflows/agentify-steps/infer";
import type { CandidateTool, Proposal } from "../../src/worker/workflows/agentify-steps/types";

// Shapes captured from smoke crawls of books.toscrape.com and the demo shop (Llama 3.3 proposals).
const proposal = (recipe: unknown, sampleInput: Record<string, unknown> = {}): Proposal => {
  const [parsed] = parseProposals({ response: { recipes: [{ recipe, sampleInput }] } }).proposals;
  if (!parsed) throw new Error("fixture recipe does not parse");
  return parsed;
};
const goto = (url: string) => ({ action: "goto", url });
const text = (selector: string, as: string) => ({ action: "extract_text", selector, as });
const urlParam = (description: string) => ({ url: { type: "string", description } });

const getBook = proposal(
  {
    name: "get_book",
    description: "Read a book's details by its url.",
    kind: "read",
    params: urlParam("Book url"),
    steps: [goto("/catalogue/{{url}}/index.html"), text("h1", "title"), text("p.price_color", "price")],
  },
  { url: "a-light-in-the-attic_1000" },
);
const getBookDetails = proposal(
  {
    name: "get_book_details",
    description: "Read a book's title, price, availability and description.",
    kind: "read",
    params: { book: { type: "string", description: "Book slug" } },
    steps: [
      goto("/catalogue/{{book}}/index.html"),
      text("h1", "title"),
      text("p.price_color", "price"),
      text("p.instock.availability", "availability"),
    ],
  },
  { book: "tipping-the-velvet_999" },
);
const addToBasket = proposal(
  {
    name: "add_to_basket",
    description: "Add a book to the basket.",
    kind: "write",
    params: urlParam("Book url"),
    steps: [
      goto("/catalogue/{{url}}/index.html"),
      { action: "click", selector: "form button[type='submit']", submit: true },
    ],
  },
  { url: "a-light-in-the-attic_1000" },
);
const bookList = {
  action: "extract_list",
  selector: "li.col-xs-6.col-sm-4",
  fields: {
    title: { selector: "h3" },
    price: { selector: "p.price_color" },
    url: { selector: "a", attr: "href" },
  },
  as: "books",
};
const getBookList = proposal({
  name: "get_book_list",
  description: "Read the books on the home page.",
  kind: "read",
  params: {},
  steps: [goto("/index.html"), bookList],
});
const getCategoryList = proposal({
  name: "get_category_list",
  description: "Read the category names and links.",
  kind: "read",
  params: {},
  steps: [
    goto("/index.html"),
    {
      action: "extract_list",
      selector: "ul.nav.nav-list ul > li",
      fields: { name: { selector: "a" }, url: { selector: "a", attr: "href" } },
      as: "categories",
    },
  ],
});
const getCategory = proposal(
  {
    name: "get_category",
    description: "Read a category's details by its url.",
    kind: "read",
    params: urlParam("Category url"),
    steps: [goto("/catalogue/category/books/{{url}}/index.html"), text("h1", "name")],
  },
  { url: "travel_2" },
);
const getCategoryBooks = proposal(
  {
    name: "get_category_books",
    description: "Read the books in a category.",
    kind: "read",
    params: urlParam("Category url"),
    steps: [goto("/catalogue/category/books/{{url}}/index.html"), text("h1", "name"), bookList],
  },
  { url: "travel_2" },
);
const getMysteryBooks = proposal({
  name: "get_mystery_books",
  description: "Read the books in the Mystery category.",
  kind: "read",
  params: {},
  steps: [goto("/catalogue/category/books/mystery_3/index.html"), bookList],
});

const SHOP = "https://shop.example.com";
const native = (name: string, pageUrl: string, kind: "read" | "write" = "read"): CandidateTool => ({
  source: "webmcp",
  name,
  description: name,
  kind,
  verifyStatus: "native",
  recipe: { source: "webmcp", pageUrl, toolName: name },
  inputSchema: { type: "object" },
});
const shopNative = [
  native("search_products", `${SHOP}/demo-shop/`),
  native("get_product", `${SHOP}/demo-shop/products/blue-kettle`),
];
const getContactPage = proposal({
  name: "get_contact_page",
  description: "Read the contact page title",
  kind: "read",
  params: {},
  steps: [goto("/demo-shop/contact"), text("h1", "title")],
});
const getProductList = proposal({
  name: "get_product_list",
  description: "Read the products on the shop page.",
  kind: "read",
  params: {},
  steps: [
    goto(`${SHOP}/demo-shop`),
    {
      action: "extract_list",
      selector: "li.product",
      fields: { name: { selector: "h2" }, price: { selector: ".price" } },
      as: "products",
    },
  ],
});
const getProductDetails = proposal(
  {
    name: "get_product_details",
    description: "Read a product's name and price.",
    kind: "read",
    params: { slug: { type: "string", description: "Product slug" } },
    steps: [goto("/demo-shop/products/{{slug}}"), text("h1", "name"), text("p.price", "price")],
  },
  { slug: "blue-kettle" },
);
const sendMessage = proposal(
  {
    name: "send_message",
    description: "Send a message through the contact form.",
    kind: "write",
    params: { message: { type: "string", description: "Message" } },
    steps: [
      goto("/demo-shop/contact"),
      { action: "fill", selector: "#message", value: "{{message}}" },
      { action: "click", selector: "form button", submit: true },
    ],
  },
  { message: "Hello" },
);

const names = (proposals: Proposal[]) => proposals.map((p) => p.recipe.name);

describe("urlTemplate", () => {
  it("replaces parameters and id or slug segments and ignores index files", () => {
    expect(urlTemplate("/catalogue/{{url}}/index.html")).toBe("/catalogue/{}");
    expect(urlTemplate("/catalogue/a-light-in-the-attic_1000/index.html")).toBe("/catalogue/{}");
    expect(urlTemplate("/catalogue/category/books/mystery_3/index.html")).toBe(
      "/catalogue/category/books/{}",
    );
    expect(urlTemplate("/index.html")).toBe(urlTemplate("/"));
    expect(urlTemplate(`${SHOP}/demo-shop/`)).toBe("/demo-shop");
    expect(urlTemplate("/demo-shop/contact")).not.toBe(urlTemplate("/demo-shop/"));
  });
});

describe("foldProposals", () => {
  it.each([
    [
      "get_mystery_books",
      "/catalogue/category/books/mystery_3/",
      "get_travel_books",
      "/catalogue/category/books/travel_2/",
    ],
    ["get_intro_v1", "/docs/v1/intro", "get_intro_v2", "/docs/v2/intro"],
  ])("keeps distinct fixed reads %s and %s", (aName, aUrl, bName, bUrl) => {
    const fixed = (name: string, url: string) =>
      proposal({
        ...getMysteryBooks.recipe,
        name,
        steps: [goto(url), bookList],
      });
    const input = [fixed(aName, aUrl), fixed(bName, bUrl)];
    expect(names(foldProposals(input, []).kept)).toEqual([aName, bName]);
    expect(foldProposals(input, []).dropped).toEqual([]);
  });

  it("keeps the parameterised query read in either order", () => {
    const general = proposal(
      {
        ...getMysteryBooks.recipe,
        name: "get_books_page",
        params: { page: { type: "string", description: "Page number" } },
        steps: [goto("/books?page={{page}}"), bookList],
      },
      { page: "2" },
    );
    const fixed = proposal({
      ...getMysteryBooks.recipe,
      name: "get_page_two",
      steps: [goto("/books?page=2"), bookList],
    });
    for (const input of [
      [fixed, general],
      [general, fixed],
    ]) {
      expect(names(foldProposals(input, []).kept)).toEqual(["get_books_page"]);
      expect(foldProposals(input, []).dropped).toEqual([
        { name: "get_page_two", reason: "same_as:get_books_page" },
      ]);
    }
  });

  it.each([
    ["get_order_details", "get_product_details"],
    ["get_store_hours", "get_store_locations"],
    ["search_product_reviews", "search_products"],
  ])("keeps %s beside native %s", (name, nativeName) => {
    const inferred = proposal({
      ...getMysteryBooks.recipe,
      name,
      steps: [goto("/"), bookList],
    });
    const result = foldProposals([inferred], [native(nativeName, "/")]);
    expect(names(result.kept)).toEqual([name]);
    expect(result.dropped).toEqual([]);
  });

  it("keeps the good books set as it is", () => {
    const input = [getBook, addToBasket, getCategoryBooks, getBookList, getCategoryList];
    expect(names(foldProposals(input, []).kept)).toEqual(names(input));
  });

  it("merges reads on the same template whose outputs are a subset, keeping the one with more fields", () => {
    const { kept, dropped } = foldProposals([getBook, addToBasket, getBookDetails, getBookList], []);
    expect(names(kept)).toEqual(["get_book_details", "add_to_basket", "get_book_list"]);
    expect(dropped).toEqual([{ name: "get_book", reason: "same_as:get_book_details" }]);
    // The kept tool still takes the book as a parameter, with a sample that works.
    expect(kept[0].recipe.params).toHaveProperty("book");
    expect(kept[0].sampleInput).toEqual({ book: "tipping-the-velvet_999" });
  });

  it("prefers the more general name when outputs are equal", () => {
    const sameFields = proposal(
      { ...getBook.recipe, name: "get_book_info", params: urlParam("Book url") },
      getBook.sampleInput,
    );
    expect(names(foldProposals([sameFields, getBook], []).kept)).toEqual(["get_book"]);
  });

  it("folds a category heading read into the category books read", () => {
    expect(names(foldProposals([getCategory, getCategoryBooks], []).kept)).toEqual(["get_category_books"]);
  });

  it("collapses a fixed-argument instance into the general tool in either order", () => {
    expect(names(foldProposals([getMysteryBooks, getCategoryBooks], []).kept)).toEqual([
      "get_category_books",
    ]);
    const { kept, dropped } = foldProposals([getCategoryBooks, getMysteryBooks], []);
    expect(names(kept)).toEqual(["get_category_books"]);
    expect(dropped).toEqual([{ name: "get_mystery_books", reason: "same_as:get_category_books" }]);
  });

  it("folds the noisy books crawl to the general set", () => {
    const noisy = [
      addToBasket,
      getBook,
      getBookDetails,
      getBookList,
      getCategory,
      getCategoryList,
      getMysteryBooks,
      getCategoryBooks,
    ];
    expect(names(foldProposals(noisy, []).kept).sort()).toEqual([
      "add_to_basket",
      "get_book_details",
      "get_book_list",
      "get_category_books",
      "get_category_list",
    ]);
  });

  it("never merges writes or reads with different outputs on the same page", () => {
    const input = [getBookList, getCategoryList, addToBasket, getBook];
    expect(names(foldProposals(input, []).kept)).toEqual(names(input));
  });

  it("drops reads that duplicate a native tool on the same page and keeps other purposes", () => {
    const { kept, dropped } = foldProposals([getProductList, getProductDetails, sendMessage], shopNative);
    expect(names(kept)).toEqual(["get_product_list", "send_message"]);
    expect(dropped).toEqual([{ name: "get_product_details", reason: "native:get_product" }]);
  });

  it("keeps a list read beside a native single-item read declared on the same page", () => {
    // Real shape: the demo shop declares get_product on its home page, where the product list lives.
    const homeNative = [
      native("search_products", `${SHOP}/demo-shop`),
      native("get_product", `${SHOP}/demo-shop`),
    ];
    const { kept, dropped } = foldProposals([getProductList, getProductDetails, sendMessage], homeNative);
    expect(names(kept)).toEqual(["get_product_list", "send_message"]);
    expect(dropped).toEqual([{ name: "get_product_details", reason: "native:get_product" }]);
  });

  it("drops parameterless reads that return only the title or one heading", () => {
    const { kept, dropped } = foldProposals([getContactPage, sendMessage, getProductList], shopNative);
    expect(names(kept)).toEqual(["send_message", "get_product_list"]);
    expect(dropped).toEqual([{ name: "get_contact_page", reason: "title_only" }]);
  });
});

describe("returnsOnlyTitle", () => {
  it("flags only parameterless single title or heading reads", () => {
    expect(returnsOnlyTitle(getContactPage.recipe)).toBe(true);
    expect(
      returnsOnlyTitle(
        proposal({ ...getContactPage.recipe, steps: [goto("/"), text("head > title", "t")] }).recipe,
      ),
    ).toBe(true);
    expect(returnsOnlyTitle(getCategory.recipe)).toBe(false);
    expect(returnsOnlyTitle(getBook.recipe)).toBe(false);
    expect(returnsOnlyTitle(sendMessage.recipe)).toBe(false);
    expect(
      returnsOnlyTitle(
        proposal({ ...getContactPage.recipe, steps: [goto("/"), text("p.address", "a")] }).recipe,
      ),
    ).toBe(false);
  });
});

describe("paramPositions", () => {
  it("normalises origins, empty segments and index files before locating parameters", () => {
    const relative = "/index.html/books//{{book}}/index.htm?page={{page}}";
    expect(paramPositions(relative)).toEqual(new Set([1, "?page"]));
    expect(paramPositions(`https://books.example${relative}`)).toEqual(paramPositions(relative));
  });
});

describe("generaliseFixedReads", () => {
  // Page summaries as the crawler records books.toscrape.com: the sidebar is the same on every page,
  // the book list and the heading change with the category.
  const BOOKS = "https://books.toscrape.com";
  const TRAVEL = "/catalogue/category/books/travel_2/index.html";
  const page = (path: string, firstBook: string, heading: string) => ({
    finalUrl: `${BOOKS}${path}`,
    summary: {
      title: heading,
      headings: [{ level: 1, text: heading }],
      forms: [],
      buttons: [],
      links: [],
      content: [{ selector: "h1", text: heading }],
      lists: [
        {
          selector: "li.col-xs-6.col-sm-4",
          count: 20,
          fields: [
            { selector: "h3", sample: firstBook },
            { selector: "p.price_color", sample: "£51.77" },
          ],
        },
        {
          selector: "ul.nav.nav-list ul > li",
          count: 50,
          fields: [{ selector: "a", sample: "Travel" }],
        },
      ],
    },
  });
  const pages = [
    page("/index.html", "A Light in the Attic", "All products"),
    page(TRAVEL, "It's Only the Himalayas", "Travel"),
  ];
  const fixedTravelList = proposal({
    name: "get_book_list",
    description: "Read the books in the Travel category.",
    kind: "read",
    params: {},
    steps: [goto(TRAVEL), text("h1", "category"), bookList],
  });
  const fixedTravelSidebar = proposal({
    name: "get_category_list",
    description: "Read the category names.",
    kind: "read",
    params: {},
    steps: [
      goto(TRAVEL),
      {
        action: "extract_list",
        selector: "ul.nav.nav-list ul > li",
        fields: { name: { selector: "a" }, url: { selector: "a", attr: "href" } },
        as: "categories",
      },
    ],
  });

  it("turns a fixed category book list into a tool that takes the category", () => {
    const { kept } = generaliseFixedReads([getBookList, fixedTravelList], pages);
    expect(names(kept)).toEqual(["get_book_list", "get_book_list_by_category"]);
    const [, general] = kept;
    expect(general.recipe.params).toEqual({
      category: expect.objectContaining({ type: "string", required: true }),
    });
    expect(general.recipe.steps[0]).toMatchObject(goto("/catalogue/category/books/{{category}}/index.html"));
    expect(general.recipe.steps.slice(1)).toEqual(fixedTravelList.recipe.steps.slice(1));
    expect(general.sampleInput).toEqual({ category: "travel_2" });
    expect(general.recipe.kind).toBe("read");
  });

  it("folds two fixed category lists into one category tool after generalising", () => {
    const MYSTERY = "/catalogue/category/books/mystery_3/index.html";
    const fixedMysteryList = proposal({
      name: "get_mystery_books",
      description: "Read the books in the Mystery category.",
      kind: "read",
      params: {},
      steps: [goto(MYSTERY), text("h1", "category"), bookList],
    });
    const twoCategories = [...pages, page(MYSTERY, "Sharp Objects", "Mystery")];
    const kept = foldAndGeneralise([getBookList, fixedTravelList, fixedMysteryList], twoCategories, []);
    const categoryTools = kept.filter((p) => "category" in (p.recipe.params ?? {}));
    expect(categoryTools).toHaveLength(1);
    expect(names(kept)).toContain("get_book_list");
  });

  it("drops the fixed value from the description and names the parameter", () => {
    const { kept } = generaliseFixedReads([getBookList, fixedTravelList], pages);
    const general = kept.find(({ recipe }) => "category" in (recipe.params ?? {}));
    expect(general?.recipe.description).toBe("Read the books in the category. Takes the category.");
  });

  it("drops the fixed value from the tool name", () => {
    const travelBooks = {
      ...fixedTravelList,
      recipe: { ...fixedTravelList.recipe, name: "get_travel_books" },
    };
    const { kept } = generaliseFixedReads([travelBooks], pages);
    expect(names(kept)).toEqual(["get_books_by_category"]);
  });

  it("drops a fixed read of site-wide content that a kept tool already returns", () => {
    const { kept, dropped } = generaliseFixedReads([getCategoryList, fixedTravelSidebar], pages);
    expect(names(kept)).toEqual(["get_category_list"]);
    expect(dropped).toEqual([{ name: "get_category_list", reason: "same_as:get_category_list" }]);
  });

  it("leaves a fixed read of site-wide content fixed when nothing else returns it", () => {
    const { kept } = generaliseFixedReads([fixedTravelSidebar], pages);
    expect(kept).toEqual([fixedTravelSidebar]);
  });

  it("leaves parameterised reads, writes and file-name pages alone", () => {
    const pageTwo = proposal({
      name: "get_book_page",
      description: "Read the second page of books.",
      kind: "read",
      params: {},
      steps: [goto("/catalogue/page-2.html"), bookList],
    });
    const input = [getCategoryBooks, getBookDetails, addToBasket, pageTwo, getBookList];
    expect(generaliseFixedReads(input, pages).kept).toEqual(input);
  });

  it("keeps the category tool whose address matches more crawled pages", () => {
    // Live crawl: the all-books page /catalogue/category/books_1/ and the category pages below books/.
    const allBooks = proposal({
      name: "get_book_list",
      description: "Read every book.",
      kind: "read",
      params: {},
      steps: [goto("/catalogue/category/books_1/index.html"), bookList],
    });
    const crawled = [
      ...pages,
      page("/catalogue/category/books_1/index.html", "Tipping the Velvet", "Books"),
      page("/catalogue/category/books/mystery_3/index.html", "Sharp Objects", "Mystery"),
    ];
    for (const input of [
      [allBooks, fixedTravelList],
      [fixedTravelList, allBooks],
    ]) {
      const { kept, dropped } = generaliseFixedReads(input, crawled);
      expect(names(kept)).toEqual(["get_book_list_by_category"]);
      expect(kept[0].recipe.steps[0]).toMatchObject(
        goto("/catalogue/category/books/{{category}}/index.html"),
      );
      expect(dropped).toEqual([
        { name: "get_book_list_by_category", reason: "same_as:get_book_list_by_category" },
      ]);
    }
  });

  it("folds a generalised category tool into the model's category tool whatever its parameter is called", () => {
    // Live crawl 2: get_category_books came from the model with {{url}}, the all-books page was fixed.
    const allBooks = proposal({
      name: "get_book_list",
      description: "Read every book.",
      kind: "read",
      params: {},
      steps: [goto("/catalogue/category/books_1/index.html"), bookList],
    });
    const modelBooks = proposal(
      {
        name: "get_category_books",
        description: "Read the books in a category.",
        kind: "read",
        params: urlParam("Category url"),
        steps: [goto("/catalogue/category/books/{{url}}/index.html"), bookList],
      },
      { url: "travel_2" },
    );
    const crawled = [
      ...pages,
      page("/catalogue/category/books_1/index.html", "Tipping the Velvet", "Books"),
      page("/catalogue/category/books/mystery_3/index.html", "Sharp Objects", "Mystery"),
    ];
    const { kept, dropped } = generaliseFixedReads([modelBooks, allBooks], crawled);
    expect(names(kept)).toEqual(["get_category_books"]);
    expect(dropped).toEqual([{ name: "get_book_list_by_category", reason: "same_as:get_category_books" }]);
  });

  it("drops a parameterised heading read on the same address as a richer read", () => {
    const { kept, dropped } = generaliseFixedReads([getCategory, getMysteryBooks, getCategoryList], pages);
    expect(names(kept)).toEqual(["get_books_by_category", "get_category_list"]);
    expect(dropped).toEqual([{ name: "get_category", reason: "heading_of:get_books_by_category" }]);
  });

  it("generalises a fixed detail read when no other page shows it", () => {
    const fixedBook = proposal({
      name: "get_book_details",
      description: "Read A Light in the Attic.",
      kind: "read",
      params: {},
      steps: [goto("/catalogue/a-light-in-the-attic_1000/index.html"), text("div.product_main h1", "title")],
    });
    const [general] = generaliseFixedReads([fixedBook], pages).kept;
    expect(general.recipe.steps[0]).toMatchObject(goto("/catalogue/{{book}}/index.html"));
    expect(general.sampleInput).toEqual({ book: "a-light-in-the-attic_1000" });
    expect(general.recipe.name).toBe("get_book_details");
  });
});
