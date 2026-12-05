import { launch, type Page } from "@cloudflare/playwright";
import { LIMITS } from "../../recipes/schema";
import { CAPS, USER_AGENT } from "./config";
import type { DomSummary, PageCrawler, WebMcpTool } from "./types";

// These types describe the document inside the function serialized by Playwright.
interface PageElement {
  id: string;
  tagName: string;
  textContent: string | null;
  innerText?: string;
  parentElement: PageElement | null;
  previousElementSibling: PageElement | null;
  children: ArrayLike<PageElement>;
  childNodes: ArrayLike<{ nodeType: number; textContent: string | null }>;
  querySelector(selector: string): PageElement | null;
  labels?: ArrayLike<PageElement>;
  method?: string;
  action?: string;
  type?: string;
  name?: string;
  required?: boolean;
  href?: string;
  getAttribute(name: string): string | null;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
}
declare const document: {
  body: PageElement | null;
  title: string;
  querySelectorAll(selector: string): ArrayLike<PageElement>;
};

export async function readDom(page: Page) {
  return page.evaluate(
    ({ textChars, selectorChars }) => {
      const clean = (value: string | null | undefined, limit = 200) =>
        (value ?? "")
          .slice(0, limit * 2)
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, limit);
      const textOf = (element: PageElement) => clean(element.innerText ?? element.textContent);
      const select = (root: typeof document | PageElement, selector: string, limit: number) =>
        Array.from(root.querySelectorAll(selector)).slice(0, limit);

      function selectorOf(element: PageElement): string {
        const path: string[] = [];
        let current: PageElement | null = element;
        while (current) {
          if (
            /^[a-z_][a-z\d_-]{0,120}$/i.test(current.id) &&
            document.querySelectorAll(`#${current.id}`).length === 1
          ) {
            path.unshift(`#${current.id}`);
            break;
          }
          const tag = current.tagName.toLowerCase();
          let position = 1;
          for (
            let sibling = current.previousElementSibling;
            sibling;
            sibling = sibling.previousElementSibling
          ) {
            if (sibling.tagName === current.tagName) position++;
          }
          path.unshift(current.parentElement ? `${tag}:nth-of-type(${position})` : tag);
          current = current.parentElement;
        }
        return path.join(" > ");
      }

      function describe<T>(elements: PageElement[], fields: (element: PageElement) => T) {
        return elements.flatMap((element) => {
          const selector = selectorOf(element);
          return selector.length <= selectorChars ? [{ selector, ...fields(element) }] : [];
        });
      }

      const buttons = "button, input[type=submit], input[type=button], [role=button]";
      const buttonText = (element: PageElement) =>
        textOf(element) || clean(element.getAttribute("aria-label") ?? element.getAttribute("value"));
      const anchors = select(document, "a[href]", 200);
      const title = clean(document.title, 500);
      // Short, class based selectors the model can reuse. Long positional paths are useless to it.
      const IDENT = /^-?[a-z_][a-z\d_-]{0,60}$/i;
      const count = (selector: string, root: typeof document | PageElement = document) => {
        try {
          return root.querySelectorAll(selector).length;
        } catch {
          return 0;
        }
      };
      function simple(element: PageElement): string {
        const classes = (element.getAttribute("class") ?? "")
          .split(/\s+/)
          .filter((name) => IDENT.test(name))
          .slice(0, 2);
        return element.tagName.toLowerCase() + classes.map((name) => `.${name}`).join("");
      }
      function shortSelector(element: PageElement): string | undefined {
        if (IDENT.test(element.id) && count(`#${element.id}`) === 1) return `#${element.id}`;
        let selector = simple(element);
        if (count(selector) === 1) return selector;
        for (let ancestor = element.parentElement, depth = 0; ancestor && depth < 4; depth++) {
          const hasHook =
            (IDENT.test(ancestor.id) && count(`#${ancestor.id}`) === 1) || simple(ancestor).includes(".");
          if (hasHook) {
            const prefix =
              IDENT.test(ancestor.id) && count(`#${ancestor.id}`) === 1
                ? `#${ancestor.id}`
                : simple(ancestor);
            selector = `${prefix} ${selector}`;
            if (count(selector) === 1) return selector.length <= selectorChars ? selector : undefined;
          }
          ancestor = ancestor.parentElement;
        }
        return undefined;
      }
      const ownText = (element: PageElement) =>
        clean(
          Array.from(element.childNodes)
            .filter((node) => node.nodeType === 3)
            .map((node) => node.textContent ?? "")
            .join(" "),
          80,
        );

      const content: NonNullable<DomSummary["content"]> = [];
      const seenContent = new Set<string>();
      for (const element of select(
        document,
        "h1, h2, h3, p, span, strong, td, th, dd, dt, time, label",
        600,
      )) {
        if (content.length >= 40) break;
        if (!ownText(element)) continue;
        if (element.parentElement && simple(element.parentElement).startsWith("a")) continue;
        const selector = shortSelector(element);
        if (!selector || seenContent.has(selector)) continue;
        seenContent.add(selector);
        content.push({ selector, text: textOf(element).slice(0, 80) });
      }

      const lists: NonNullable<DomSummary["lists"]> = [];
      const seenLists = new Set<string>();
      for (const parent of select(document, "ul, ol, tbody, table, section, div, main, nav", 3000)) {
        if (lists.length >= 8) break;
        const groups = new Map<string, number>();
        for (const child of Array.from(parent.children)) {
          const key = simple(child);
          groups.set(key, (groups.get(key) ?? 0) + 1);
        }
        for (const [key, size] of groups) {
          if (size < 3 || ["br", "script", "style", "option"].includes(key)) continue;
          const parentSelector = shortSelector(parent) ?? simple(parent);
          let selector = `${parentSelector} > ${key}`;
          if (count(selector) < size) continue;
          // Prefer a class based item selector on its own when it matches the same items.
          if (key.includes(".") && count(key) === count(selector)) selector = key;
          if (seenLists.has(selector) || selector.length > selectorChars) continue;
          const first = parent.querySelector(`:scope > ${key}`);
          if (!first) continue;
          const fields: NonNullable<DomSummary["lists"]>[number]["fields"] = [];
          const seenFields = new Set<string>();
          for (const inner of [
            first,
            ...Array.from(first.querySelectorAll("a, h1, h2, h3, h4, p, span, strong, td, img, time")),
          ]) {
            if (fields.length >= 8) break;
            let relative = inner === first ? "" : simple(inner);
            if (relative && first.querySelector(relative) !== inner && inner.parentElement) {
              relative = `${simple(inner.parentElement)} ${relative}`;
            }
            if (relative && first.querySelector(relative) !== inner) continue;
            const href = inner.getAttribute("href");
            const label = inner.getAttribute("title") ?? inner.getAttribute("alt");
            const text = textOf(inner).slice(0, 60);
            if (href && !seenFields.has(`${relative}@href`)) {
              seenFields.add(`${relative}@href`);
              fields.push({ selector: relative, attr: "href", sample: href.slice(0, 100) });
            }
            if (label && !seenFields.has(`${relative}@title`)) {
              seenFields.add(`${relative}@title`);
              fields.push({
                selector: relative,
                attr: inner.getAttribute("title") ? "title" : "alt",
                sample: label.slice(0, 60),
              });
            }
            if (text && relative && !seenFields.has(relative)) {
              seenFields.add(relative);
              fields.push({ selector: relative, sample: text });
            }
          }
          if (fields.length === 0) continue;
          seenLists.add(selector);
          lists.push({ selector, count: count(selector), fields });
        }
      }
      lists.sort((a, b) => b.fields.length * Math.min(b.count, 20) - a.fields.length * Math.min(a.count, 20));

      const summary: DomSummary = {
        title,
        headings: select(document, "h1, h2, h3, h4, h5, h6", 50).map((element) => ({
          level: Number(element.tagName.slice(1)),
          text: textOf(element),
        })),
        forms: describe(select(document, "form", 20), (form) => ({
          method: form.method ?? "get",
          action: (form.action ?? "").slice(0, 2000),
          inputs: describe(select(form, "input:not([type=hidden]), select, textarea", 30), (input) => ({
            name: clean(input.name, 100),
            type: input.type ?? input.tagName.toLowerCase(),
            label: clean(input.labels?.[0]?.textContent ?? input.getAttribute("aria-label")),
            required: input.required === true,
          })),
          buttons: describe(select(form, buttons, 20), (element) => ({
            text: buttonText(element),
            type: element.type ?? "",
          })),
        })),
        buttons: describe(select(document, buttons, 50), (element) => ({ text: buttonText(element) })),
        links: anchors
          .slice(0, 100)
          .flatMap((anchor) =>
            anchor.href && anchor.href.length <= 2000 ? [{ href: anchor.href, text: textOf(anchor) }] : [],
          ),
        content,
        lists,
      };

      return {
        title,
        summary,
        text: clean(document.body?.innerText ?? document.body?.textContent, textChars),
        links: anchors.flatMap(({ href }) => (href && href.length <= 2000 ? [href] : [])),
      };
    },
    { textChars: CAPS.textChars, selectorChars: LIMITS.maxSelectorLength },
  );
}

async function readWebMcpTools(page: Page): Promise<WebMcpTool[]> {
  try {
    const session = await page.context().newCDPSession(page);
    try {
      const tools = new Map<string, WebMcpTool>();
      session.on("WebMCP.toolsAdded", ({ tools: added }) => {
        for (const tool of added) {
          const { name, description, inputSchema } = tool;
          // CDP reports the page's readOnlyHint as annotations.readOnly. An omitted hint can arrive as false.
          const readOnly = tool.annotations?.readOnly;
          const consequential = readOnly === true ? false : readOnly === false ? true : undefined;
          tools.set(name, {
            name,
            description,
            inputSchema: inputSchema ?? { type: "object" },
            consequential: typeof consequential === "boolean" ? consequential : undefined,
          });
        }
      });
      session.on("WebMCP.toolsRemoved", ({ tools: removed }) => {
        for (const { name } of removed) tools.delete(name);
      });
      await session.send("WebMCP.enable");
      // Kitesurf can replay existing registrations after it replies to enable.
      if (tools.size === 0) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            session.off("WebMCP.toolsAdded", onRegistration);
            resolve();
          }, 250);
          function onRegistration() {
            clearTimeout(timer);
            resolve();
          }
          session.once("WebMCP.toolsAdded", onRegistration);
        });
      }
      return [...tools.values()].slice(0, 30);
    } finally {
      await session.detach().catch(() => {});
    }
  } catch {
    console.warn("Agentify WebMCP discovery failed");
    return [];
  }
}

async function cleanHtml(html: string): Promise<string> {
  return new HTMLRewriter()
    .on("script, style, noscript", {
      element(element) {
        element.remove();
      },
    })
    .transform(new Response(html))
    .text();
}

export function kitesurfCrawler(env: Pick<Env, "BROWSER">): PageCrawler {
  return {
    async capture(url) {
      const browser = await launch(env.BROWSER, { browser: "kitesurf" });
      try {
        const context = await browser.newContext({ userAgent: USER_AGENT });
        const page = await context.newPage();
        const response = await page.goto(url, { waitUntil: "load", timeout: 30_000 });
        const finalUrl = page.url();
        const [dom, html, webmcpTools] = await Promise.all([
          readDom(page),
          page.content().then(cleanHtml),
          readWebMcpTools(page),
        ]);
        const screenshot = await page.screenshot({ timeout: 5_000 }).catch(() => undefined);
        if (page.url() !== finalUrl) throw new Error("page_navigated_during_capture");
        return {
          url,
          finalUrl,
          status: response?.status() ?? 0,
          ...dom,
          html,
          webmcpTools,
          screenshot,
        };
      } finally {
        await browser.close().catch(() => {});
      }
    },
  };
}
