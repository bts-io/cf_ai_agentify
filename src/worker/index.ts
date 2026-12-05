import { Hono } from "hono";
import { handleAgentRoute } from "./api/agent-route";
import { createSitesApi } from "./api/sites";
import { ensureVisitorCookie } from "./api/visitor";
import { demoShop } from "./demo-shop";
import { handleMcpRoute } from "./mcp/site-mcp";

export { SiteAgent } from "./agents/site-agent";
export { SiteChatAgent } from "./agents/site-chat-agent";
export { SiteMcp } from "./mcp/site-mcp";
export { AgentifyWorkflow } from "./workflows/agentify";

const app = new Hono<{ Bindings: Env }>();

app.use("/api/*", ensureVisitorCookie);
app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api/sites", createSitesApi());
app.all("/agents/*", (c) => handleAgentRoute(c.req.raw, c.env));
app.all("/mcp/:siteId", (c) => handleMcpRoute(c.req.raw, c.env, c.req.param("siteId")));
app.route("/demo-shop", demoShop);
app.notFound(async (c) => {
  const { path } = c.req;
  if (path === "/api" || path.startsWith("/api/")) {
    return c.text("404 Not Found", 404);
  }

  const { default: start } = await import("@tanstack/react-start/server-entry");
  return start.fetch(c.req.raw);
});

export default app;
