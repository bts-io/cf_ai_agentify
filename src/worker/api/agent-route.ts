import { routeAgentRequest } from "agents";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { sites } from "../db/schema";
import { isValidSiteId } from "../mcp/site-tools";
import { chatInstanceName, parseChatInstanceName, readVisitorId } from "./visitor";

type AgentRoute = { className: string; name: string };

function agentNotFound(): Response {
  return Response.json({ error: { code: "not_found", message: "Site agent not found." } }, { status: 404 });
}

export async function guardAgentRoute(
  { className, name }: AgentRoute,
  siteExists: (id: string) => Promise<boolean>,
  visitorId: string | null = null,
): Promise<Response | undefined> {
  if (className === "SiteAgent") {
    if (!isValidSiteId(name) || !(await siteExists(name))) return agentNotFound();
    return;
  }
  if (className === "SiteChatAgent") {
    const chat = parseChatInstanceName(name);
    if (!chat || !visitorId || chat.visitorId !== visitorId || !(await siteExists(chat.siteId))) {
      return agentNotFound();
    }
    return;
  }
  return agentNotFound();
}

/**
 * Chat instances are named `${siteId}.${visitorId}`. The browser addresses its chat by site id alone and the
 * Worker adds the visitor id from the HttpOnly cookie, so a page never needs, and cannot choose, another
 * visitor's instance. A full name is accepted only when its visitor part is the caller's own.
 */
function chatRequest(request: Request, url: URL, name: string, visitorId: string | null): Request | null {
  if (!visitorId) return null;
  if (isValidSiteId(name)) {
    const segments = url.pathname.split("/");
    segments[3] = chatInstanceName(name, visitorId);
    const rewritten = new URL(url);
    rewritten.pathname = segments.join("/");
    return new Request(rewritten, request);
  }
  return parseChatInstanceName(name)?.visitorId === visitorId ? request : null;
}

export async function handleAgentRoute(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const [, prefix, namespace, name, ...tail] = url.pathname.split("/");
  if (prefix !== "agents" || !name || tail.includes("sub")) return agentNotFound();

  const visitorId = readVisitorId(request.headers);
  let routed: Request | null = null;
  if (namespace === "site-agent" && isValidSiteId(name)) routed = request;
  if (namespace === "site-chat-agent") routed = chatRequest(request, url, name, visitorId);
  if (!routed) return agentNotFound();

  const siteExists = async (id: string) => {
    const row = await drizzle(env.DB).select({ id: sites.id }).from(sites).where(eq(sites.id, id)).get();
    return row !== undefined;
  };
  const guard = (_request: Request, route: AgentRoute) => guardAgentRoute(route, siteExists, visitorId);
  const response = await routeAgentRequest(routed, env, { onBeforeConnect: guard, onBeforeRequest: guard });
  return response ?? agentNotFound();
}
