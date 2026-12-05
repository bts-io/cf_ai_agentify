import type { CandidateTool, CrawledPage } from "./types";

export function collectWebMcpTools(pages: CrawledPage[]): CandidateTool[] {
  const tools = new Map<string, CandidateTool>();
  for (const page of pages) {
    for (const tool of page.webmcpTools) {
      if (tools.size === 30) return [...tools.values()];
      if (tools.has(tool.name)) continue;
      tools.set(tool.name, {
        source: "webmcp",
        name: tool.name,
        description: tool.description,
        kind: tool.consequential === false ? "read" : "write",
        recipe: { source: "webmcp", pageUrl: page.finalUrl, toolName: tool.name },
        inputSchema: tool.inputSchema,
        verifyStatus: "native",
      });
    }
  }
  return [...tools.values()];
}
