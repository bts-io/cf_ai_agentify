import { CAPS } from "./config";
import type { CrawledPage, PageCapture } from "./types";

const encoder = new TextEncoder();

export function snapshotKeys(siteId: string, runId: string, index: number) {
  const prefix = `sites/${siteId}/${runId}/${index}`;
  return { html: `${prefix}.html`, png: `${prefix}.png`, json: `${prefix}.json` };
}

export function toCrawledPage(capture: PageCapture, index: number, snapshotKey: string): CrawledPage {
  const { url, finalUrl, title } = capture;
  const page: CrawledPage = {
    index,
    url,
    finalUrl,
    title: title.slice(0, 512),
    summary: {
      title: capture.summary.title.slice(0, 512),
      headings: [],
      forms: [],
      buttons: [],
      links: [],
      content: [],
      lists: [],
    },
    text: "",
    links: [],
    webmcpTools: [],
    snapshotKey,
  };

  // Keep room for the workflow's serialization overhead.
  const size = (value: unknown) => encoder.encode(JSON.stringify(value)).byteLength;
  let remaining = 62 * 1024 - size(page);
  if (remaining < 0) throw new Error("page_metadata_too_large");

  function fitItems<T>(items: T[], limit: number, budget = remaining): T[] {
    const kept: T[] = [];
    let available = Math.min(remaining, budget);
    for (const item of items.slice(0, limit)) {
      const bytes = size(item) + (kept.length > 0 ? 1 : 0);
      if (bytes > available) continue;
      kept.push(item);
      available -= bytes;
      remaining -= bytes;
    }
    return kept;
  }

  page.webmcpTools = fitItems(capture.webmcpTools, 30, 24 * 1024);
  page.links = fitItems(capture.links, 200, 12 * 1024);
  page.summary.lists = fitItems(capture.summary.lists ?? [], 8, 8 * 1024);
  page.summary.content = fitItems(capture.summary.content ?? [], 40, 4 * 1024);
  page.summary.headings = fitItems(capture.summary.headings, 50, 6 * 1024);
  page.summary.forms = fitItems(capture.summary.forms, 20, 12 * 1024);
  page.summary.buttons = fitItems(capture.summary.buttons, 50, 6 * 1024);
  page.summary.links = fitItems(capture.summary.links, 100, 6 * 1024);

  let text = capture.text.slice(0, CAPS.textChars);
  while (size(text) - 2 > remaining) text = text.slice(0, Math.floor(text.length / 2));
  page.text = text;
  return page;
}
