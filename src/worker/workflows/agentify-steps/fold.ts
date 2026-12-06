import { type Recipe, RecipeSchema } from "../../recipes/schema";
import type { CandidateTool, CrawledPage, Proposal } from "./types";

/**
 * Folds near-duplicate inferred tools after inference and before testing. Deterministic, no model call:
 * 1. Reads on the same page template whose outputs are the same or a subset of each other become one tool.
 * 2. A fixed-argument instance (get_mystery_books) folds into the tool that takes that part as a parameter.
 * 3. Reads that repeat a native WebMCP tool's job on the same page are dropped, since native tools win.
 * 4. Reads with no parameters whose only output is the page title or one heading are dropped.
 */

/** A path segment or query value that names one item rather than a kind of page. */
function isVariable(part: string): boolean {
  return part.includes("{{") || /\d/.test(part);
}

/**
 * The page template a recipe opens: its first goto with parameters and id or slug segments replaced by {}.
 * Index file names and trailing slashes are dropped so / and /index.html match.
 */
function normalisedUrl(url: string): { segments: string[]; query: [string, string][] } | undefined {
  const parsed = URL.parse(url.replace(/\{\{[a-z0-9_]+\}\}/g, "P1ACEHOLDER"), "https://site.invalid");
  if (!parsed) return undefined;
  const restore = (part: string) => part.replace(/P1ACEHOLDER/g, "{{p}}");
  return {
    segments: parsed.pathname
      .split("/")
      .map(restore)
      .filter((segment) => segment !== "" && !/^index\.\w+$/.test(segment)),
    query: [...parsed.searchParams.entries()].map(([key, value]) => [key, restore(value)]),
  };
}

export function urlTemplate(url: string): string {
  const parsed = normalisedUrl(url);
  if (!parsed) return url;
  const segments = parsed.segments.map((segment) => (isVariable(segment) ? "{}" : segment));
  const query = parsed.query.map(([key, value]) => `${key}=${isVariable(value) ? "{}" : value}`).sort();
  return `/${segments.join("/")}${query.length ? `?${query.join("&")}` : ""}`;
}

/** Two templates match when every segment is equal or one side is a parameter or id there. */
export function templatesMatch(a: string, b: string): boolean {
  const left = urlTemplate(a).split("/");
  const right = urlTemplate(b).split("/");
  return (
    left.length === right.length &&
    left.every((segment, index) => segment === right[index] || segment === "{}" || right[index] === "{}")
  );
}

function entryUrl(recipe: Recipe): string | undefined {
  const goto = recipe.steps.find((step) => step.action === "goto");
  return goto?.action === "goto" ? goto.url : undefined;
}

/** Positions in the template where the recipe takes a parameter. */
export function paramPositions(url: string): Set<number | string> {
  const parsed = normalisedUrl(url);
  const positions = new Set<number | string>();
  if (!parsed) return positions;
  parsed.segments.forEach((segment, index) => {
    if (segment.includes("{{")) positions.add(index);
  });
  for (const [key, value] of parsed.query) {
    if (value.includes("{{")) positions.add(`?${key}`);
  }
  return positions;
}

const normaliseSelector = (selector: string) => selector.trim().replace(/\s+/g, " ").toLowerCase();

/** What a read returns, as selectors. A list counts its item selector and each field selector. */
export function outputSelectors(recipe: Recipe): Set<string> {
  const selectors = new Set<string>();
  for (const step of recipe.steps) {
    if (step.action === "extract_text") selectors.add(normaliseSelector(step.selector));
    if (step.action === "extract_attr") selectors.add(`${normaliseSelector(step.selector)}@${step.attr}`);
    if (step.action === "extract_list") {
      const item = normaliseSelector(step.selector);
      selectors.add(item);
      for (const field of Object.values(step.fields)) {
        selectors.add(`${item} ${normaliseSelector(field.selector ?? "")}@${field.attr ?? "text"}`);
      }
    }
  }
  return selectors;
}

function isSubset<T>(a: Set<T>, b: Set<T>): boolean {
  return [...a].every((item) => b.has(item));
}

function hasInteraction(recipe: Recipe): boolean {
  return recipe.steps.some(
    (step) => step.action === "fill" || step.action === "select" || step.action === "click",
  );
}

const TITLE_SELECTOR = /^(title|h[1-6])([.#][\w-]+)*$/;

/** True for a read with no parameters whose only output is the page title or a single heading. */
export function returnsOnlyTitle(recipe: Recipe): boolean {
  if (recipe.kind !== "read" || Object.keys(recipe.params).length > 0) return false;
  const outputs = recipe.steps.filter((step) => step.action.startsWith("extract_"));
  if (outputs.length !== 1) return false;
  const [output] = outputs;
  if (output.action !== "extract_text") return false;
  const last =
    normaliseSelector(output.selector)
      .split(/[\s>+~]+/)
      .pop() ?? "";
  return TITLE_SELECTOR.test(last);
}

const VERBS: Record<string, string> = {
  get: "read",
  read: "read",
  fetch: "read",
  list: "read",
  show: "read",
  view: "read",
  search: "search",
  find: "search",
  query: "search",
  lookup: "search",
};

/**
 * A name's verb class, its nouns (singular) and whether it reads a collection: get_product_details gives
 * read, product, single; get_product_list and get_products read a collection.
 */
/** Words ending in s that do not name several things. */
const NOT_PLURAL = new Set(["details", "status", "news", "address", "access", "progress", "terms"]);
const GENERIC_NOUNS = new Set(["list", "all", "details", "info", "data", "page"]);
const plural = (word: string) => /[^s]s$/.test(word) && !NOT_PLURAL.has(word);

export function nameParts(name: string): { verb: string; nouns: Set<string>; collection: boolean } {
  const [first, ...rest] = name.split("_");
  const verb = VERBS[first];
  const words = verb ? rest : [first, ...rest];
  const collection = words.some((word) => word === "list" || word === "all" || plural(word));
  const nouns = new Set(
    words
      .filter((word) => word.length > 2 && !GENERIC_NOUNS.has(word))
      .map((word) => (plural(word) ? word.slice(0, -1) : word)),
  );
  return { verb: verb ?? "read", nouns, collection };
}

/** True when the native tool's page is the inferred page or a section above it (/shop above /shop/products/{}). */
function onNativePage(url: string, pageUrl: string): boolean {
  if (templatesMatch(url, pageUrl)) return true;
  const page = urlTemplate(pageUrl);
  return urlTemplate(url).startsWith(page === "/" ? "/" : `${page}/`);
}

/** True when an inferred read does the job a native tool already does on the same page. */
function duplicatesNative(recipe: Recipe, native: Extract<CandidateTool, { source: "webmcp" }>): boolean {
  if (native.kind !== "read") return false;
  const url = entryUrl(recipe);
  if (!url || !onNativePage(url, native.recipe.pageUrl)) return false;
  const mine = nameParts(recipe.name);
  const theirs = nameParts(native.name);
  return (
    mine.verb === theirs.verb &&
    mine.collection === theirs.collection &&
    mine.nouns.size > 0 &&
    isSubset(mine.nouns, theirs.nouns)
  );
}

/**
 * Picks the tool to keep from two that do the same job. A tool that takes a parameter wherever the other
 * does covers it; then more outputs win, then the shorter (more general) name, then the earlier one.
 */
function prefer(a: Proposal, b: Proposal): Proposal {
  const aParams = paramPositions(entryUrl(a.recipe) ?? "");
  const bParams = paramPositions(entryUrl(b.recipe) ?? "");
  const aCovers = isSubset(bParams, aParams);
  const bCovers = isSubset(aParams, bParams);
  if (aCovers !== bCovers) return aCovers ? a : b;
  const fields = outputSelectors(b.recipe).size - outputSelectors(a.recipe).size;
  if (fields !== 0) return fields > 0 ? b : a;
  const words = b.recipe.name.split("_").length - a.recipe.name.split("_").length;
  if (words !== 0) return words < 0 ? b : a;
  return a;
}

function sameJob(a: Recipe, b: Recipe): boolean {
  if (a.kind !== "read" || b.kind !== "read" || hasInteraction(a) || hasInteraction(b)) return false;
  const aUrl = entryUrl(a);
  const bUrl = entryUrl(b);
  if (!aUrl || !bUrl || !templatesMatch(aUrl, bUrl)) return false;
  const left = normalisedUrl(aUrl);
  const right = normalisedUrl(bUrl);
  if (!left || !right) return false;
  if (
    left.segments.some(
      (segment, index) =>
        segment !== right.segments[index] &&
        !segment.includes("{{") &&
        !right.segments[index]?.includes("{{"),
    )
  )
    return false;
  const aOut = outputSelectors(a);
  const bOut = outputSelectors(b);
  return aOut.size > 0 && bOut.size > 0 && (isSubset(aOut, bOut) || isSubset(bOut, aOut));
}

export type FoldResult = { kept: Proposal[]; dropped: { name: string; reason: string }[] };

export function foldProposals(proposals: Proposal[], native: CandidateTool[]): FoldResult {
  const dropped: FoldResult["dropped"] = [];
  const nativeTools = native.filter(
    (tool): tool is Extract<CandidateTool, { source: "webmcp" }> => tool.source === "webmcp",
  );
  const kept: Proposal[] = [];
  for (const proposal of proposals) {
    const { recipe } = proposal;
    if (returnsOnlyTitle(recipe)) {
      dropped.push({ name: recipe.name, reason: "title_only" });
      continue;
    }
    const twin = nativeTools.find((tool) => duplicatesNative(recipe, tool));
    if (recipe.kind === "read" && twin) {
      dropped.push({ name: recipe.name, reason: `native:${twin.name}` });
      continue;
    }
    // Merge with every kept tool doing the same job, so a later general tool absorbs all its instances.
    let winner = proposal;
    let position = -1;
    for (let index = kept.findIndex((other) => sameJob(other.recipe, winner.recipe)); index >= 0; ) {
      const next = prefer(kept[index], winner);
      const loser = next === winner ? kept[index] : winner;
      dropped.push({ name: loser.recipe.name, reason: `same_as:${next.recipe.name}` });
      kept.splice(index, 1);
      position = position < 0 ? index : Math.min(position, index);
      winner = next;
      index = kept.findIndex((other) => sameJob(other.recipe, winner.recipe));
    }
    kept.splice(position < 0 ? kept.length : position, 0, winner);
  }
  return { kept, dropped };
}

type SeenPage = Pick<CrawledPage, "finalUrl" | "summary">;

function pathKey(url: string): string | undefined {
  return normalisedUrl(url)?.segments.join("/");
}

/** What each output of a read showed on one page: list samples or the text under a selector. */
function outputSample(recipe: Recipe, page: SeenPage): (string | undefined)[] {
  const { lists = [], content = [] } = page.summary;
  return recipe.steps.flatMap((step) => {
    if (step.action === "extract_list") {
      const list = lists.find(
        (entry) => normaliseSelector(entry.selector) === normaliseSelector(step.selector),
      );
      return [list?.fields.map((field) => `${field.selector}=${field.sample}`).join("\n")];
    }
    if (step.action === "extract_text") {
      const entry = content.find(
        (item) => normaliseSelector(item.selector) === normaliseSelector(step.selector),
      );
      return [entry?.text];
    }
    return [];
  });
}

/**
 * True when every output of the read shows the same thing on another page of the site, so it does not
 * depend on the address (a sidebar or menu repeated on every page).
 */
function isSiteWide(recipe: Recipe, url: string, pages: SeenPage[]): boolean {
  const key = pathKey(url);
  const own = pages.find((page) => pathKey(page.finalUrl) === key);
  if (!own) return false;
  const mine = outputSample(recipe, own);
  if (mine.length === 0 || mine.some((sample) => sample === undefined)) return false;
  return pages.some((page) => {
    if (pathKey(page.finalUrl) === key) return false;
    const theirs = outputSample(recipe, page);
    return theirs.every((sample, index) => sample === mine[index]);
  });
}

/** Parameter name for a path segment: the nearest section name above it (category in /category/books/{}). */
function paramName(segments: string[], index: number, recipe: Recipe): string {
  for (let at = index - 1; at > 0; at--) {
    const word = segments[at].toLowerCase();
    if (/^[a-z]+$/.test(word) && !plural(word)) return word;
  }
  for (let at = index - 1; at >= 0; at--) {
    const word = segments[at].toLowerCase();
    if (/^[a-z]+$/.test(word) && plural(word)) return word.slice(0, -1);
  }
  const [noun] = nameParts(recipe.name).nouns;
  return noun && /^[a-z][a-z0-9]*$/.test(noun) ? noun : "id";
}

/** The tool name without words taken from the fixed value, saying which parameter it now takes. */
function generalName(name: string, value: string, param: string): string {
  const fixed = new Set(
    value
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((word) => word.length > 2),
  );
  const [verb, ...rest] = name.split("_");
  const words = [verb, ...rest.filter((word) => !fixed.has(word))];
  if (!words.includes(param)) words.push("by", param);
  return words.join("_");
}

/** The description without words taken from the fixed value, ending with the parameter it now takes. */
function generalDescription(description: string, value: string, param: string): string {
  const fixed = new Set(
    value
      .toLowerCase()
      .split(/[^a-z]+/)
      .filter((word) => word.length > 2),
  );
  const kept = description
    .split(/\s+/)
    .filter((word) => !fixed.has(word.toLowerCase().replace(/[^a-z]/g, "")))
    .join(" ")
    .replace(/\s*\.?$/, ".");
  return `${kept} Takes the ${param}.`;
}

/**
 * Turns a fixed-argument read that is the only tool for its page kind into one that takes the changing
 * path segment as a parameter (get_book_list on /category/books/travel_2/ becomes
 * get_book_list_by_category). Reads whose outputs show the same thing on other pages are site-wide
 * content, not an instance: they stay fixed, or are dropped when a kept read already returns them.
 * Runs after foldProposals, so any general tool for the same template has already absorbed its instances.
 */
export function generaliseFixedReads(proposals: Proposal[], pages: SeenPage[]): FoldResult {
  const dropped: FoldResult["dropped"] = [];
  const kept: Proposal[] = [];
  const generalised = new Set<Proposal>();
  for (const proposal of proposals) {
    const { recipe } = proposal;
    const url = entryUrl(recipe);
    const parsed = url ? normalisedUrl(url) : undefined;
    if (
      !url ||
      !parsed ||
      recipe.kind !== "read" ||
      Object.keys(recipe.params).length > 0 ||
      hasInteraction(recipe)
    ) {
      kept.push(proposal);
      continue;
    }
    const variable = parsed.segments.flatMap((segment, index) =>
      index > 0 && /\d/.test(segment) && !segment.includes(".") ? [index] : [],
    );
    if (variable.length !== 1) {
      kept.push(proposal);
      continue;
    }
    if (isSiteWide(recipe, url, pages)) {
      // A read on another page that returns at least the same outputs makes this one redundant.
      const mine = outputSelectors(recipe);
      const covers = (other: Proposal) =>
        other !== proposal &&
        other.recipe.kind === "read" &&
        pathKey(entryUrl(other.recipe) ?? "") !== pathKey(url) &&
        isSubset(mine, outputSelectors(other.recipe));
      const owner = kept.find(covers) ?? proposals.slice(proposals.indexOf(proposal) + 1).find(covers);
      if (owner) dropped.push({ name: recipe.name, reason: `same_as:${owner.recipe.name}` });
      else kept.push(proposal);
      continue;
    }
    const [index] = variable;
    const raw = parsed.segments[index];
    let value: string;
    try {
      value = decodeURIComponent(raw);
    } catch {
      kept.push(proposal);
      continue;
    }
    const param = paramName(parsed.segments, index, recipe);
    const target = URL.parse(url, "https://site.invalid");
    if (!target) {
      kept.push(proposal);
      continue;
    }
    const rawSegments = target.pathname.split("/");
    const at = rawSegments.lastIndexOf(raw);
    rawSegments[at] = `{{${param}}}`;
    const path = `${rawSegments.join("/")}${target.search}`;
    const gotoUrl = target.origin === "https://site.invalid" ? path : `${target.origin}${path}`;
    const first = recipe.steps.findIndex((step) => step.action === "goto");
    const steps = recipe.steps.map((step, position) =>
      position === first && step.action === "goto" ? { ...step, url: gotoUrl } : step,
    );
    const result = RecipeSchema.safeParse({
      ...recipe,
      name: generalName(recipe.name, value, param),
      description: generalDescription(recipe.description, value, param),
      params: {
        [param]: {
          type: "string",
          description: `The ${param} part of the page address, for example ${value}`,
          required: true,
        },
      },
      steps,
    });
    if (!result.success) {
      kept.push(proposal);
      continue;
    }
    const general = { recipe: result.data, sampleInput: { [param]: value } };
    generalised.add(general);
    kept.push(general);
  }
  return foldAcrossDepth(kept, generalised, pages, dropped);
}

/** Fixed segments and the one parameter position of a single-parameter read's address. */
function addressShape(recipe: Recipe): { fixed: string[]; at: number; length: number } | undefined {
  const url = entryUrl(recipe);
  const parsed = url ? normalisedUrl(url) : undefined;
  if (!parsed || parsed.query.length > 0) return undefined;
  const at = parsed.segments.findIndex((segment) => segment.includes("{{"));
  if (at < 0 || parsed.segments.findLastIndex((segment) => segment.includes("{{")) !== at) return undefined;
  return { fixed: parsed.segments.slice(0, at), at, length: parsed.segments.length };
}

function crawledMatches(recipe: Recipe, pages: SeenPage[]): number {
  const shape = addressShape(recipe);
  if (!shape) return 0;
  return pages.filter((page) => {
    const segments = normalisedUrl(page.finalUrl)?.segments ?? [];
    return (
      segments.length === shape.length && shape.fixed.every((segment, index) => segments[index] === segment)
    );
  }).length;
}

/**
 * Two single-parameter reads with the same outputs whose addresses differ only in depth
 * below a shared section (/category/{} and /category/books/{}) do one job. At least one must be a
 * generalised fixed instance. The one whose address matches more crawled pages wins, then the earlier.
 */
function foldAcrossDepth(
  proposals: Proposal[],
  generalised: Set<Proposal>,
  pages: SeenPage[],
  dropped: FoldResult["dropped"],
): FoldResult {
  const sameJob = (a: Proposal, b: Proposal) => {
    if (!generalised.has(a) && !generalised.has(b)) return false;
    if (a.recipe.kind !== "read" || b.recipe.kind !== "read") return false;
    if (Object.keys(a.recipe.params).length !== 1 || Object.keys(b.recipe.params).length !== 1) return false;
    const left = addressShape(a.recipe);
    const right = addressShape(b.recipe);
    if (!left || !right || left.at === right.at) return false;
    const [short, long] = left.at < right.at ? [left, right] : [right, left];
    if (!short.fixed.every((segment, index) => long.fixed[index] === segment)) return false;
    const aOut = outputSelectors(a.recipe);
    const bOut = outputSelectors(b.recipe);
    return aOut.size > 0 && bOut.size > 0 && (isSubset(aOut, bOut) || isSubset(bOut, aOut));
  };
  const kept: Proposal[] = [];
  for (const proposal of proposals) {
    const index = kept.findIndex((other) => sameJob(other, proposal));
    if (index < 0) {
      kept.push(proposal);
      continue;
    }
    const other = kept[index];
    const wins = crawledMatches(proposal.recipe, pages) > crawledMatches(other.recipe, pages);
    const [winner, loser] = wins ? [proposal, other] : [other, proposal];
    dropped.push({ name: loser.recipe.name, reason: `same_as:${winner.recipe.name}` });
    kept[index] = winner;
  }
  return dropHeadingReads(kept, dropped);
}

/** True for a read whose only output is the page title or one heading. */
function onlyHeading(recipe: Recipe): boolean {
  const outputs = recipe.steps.filter((step) => step.action.startsWith("extract_"));
  if (outputs.length !== 1 || outputs[0].action !== "extract_text") return false;
  const last =
    normaliseSelector(outputs[0].selector)
      .split(/[\s>+~]+/)
      .pop() ?? "";
  return TITLE_SELECTOR.test(last);
}

/**
 * A parameterised read that returns only the heading (get_category on /category/books/{{url}}) adds nothing
 * beside a richer read that takes the same part of the same address: the caller already knows the value.
 */
function dropHeadingReads(proposals: Proposal[], dropped: FoldResult["dropped"]): FoldResult {
  const kept = proposals.filter((proposal) => {
    const { recipe } = proposal;
    if (recipe.kind !== "read" || Object.keys(recipe.params).length === 0 || !onlyHeading(recipe))
      return true;
    const url = entryUrl(recipe);
    if (!url) return true;
    const positions = paramPositions(url);
    const richer = proposals.find((other) => {
      const otherUrl = entryUrl(other.recipe);
      if (other === proposal || other.recipe.kind !== "read" || !otherUrl || onlyHeading(other.recipe))
        return false;
      const otherPositions = paramPositions(otherUrl);
      return (
        templatesMatch(url, otherUrl) &&
        positions.size === otherPositions.size &&
        isSubset(positions, otherPositions) &&
        !hasInteraction(other.recipe)
      );
    });
    if (!richer) return true;
    dropped.push({ name: recipe.name, reason: `heading_of:${richer.recipe.name}` });
    return false;
  });
  return { kept, dropped };
}

/** The whole post-inference pass: fold, turn fixed instances into general tools, then fold those again. */
export function foldAndGeneralise(
  proposals: Proposal[],
  pages: SeenPage[],
  native: CandidateTool[],
): Proposal[] {
  const folded = foldProposals(proposals, native).kept;
  return foldProposals(generaliseFixedReads(folded, pages).kept, native).kept;
}
