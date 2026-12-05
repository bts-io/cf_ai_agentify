import type { MiddlewareHandler } from "hono";
import { isValidSiteId } from "../mcp/site-tools";

export const VISITOR_COOKIE = "__Host-agentify_visitor";
const VISITOR_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;
const VISITOR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isVisitorId(value: string): boolean {
  return VISITOR_ID.test(value);
}

export function readVisitorId(headers: Headers): string | null {
  for (const pair of (headers.get("cookie") ?? "").split(";")) {
    const index = pair.indexOf("=");
    if (index === -1 || pair.slice(0, index).trim() !== VISITOR_COOKIE) continue;
    const value = pair.slice(index + 1).trim();
    if (isVisitorId(value)) return value;
  }
  return null;
}

export function visitorCookie(visitorId: string): string {
  return `${VISITOR_COOKIE}=${visitorId}; Path=/; Max-Age=${VISITOR_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Lax`;
}

/** Site ids never contain a dot, so the first dot separates the site from the visitor. */
export function chatInstanceName(siteId: string, visitorId: string): string {
  return `${siteId}.${visitorId}`;
}

export function parseChatInstanceName(name: string): { siteId: string; visitorId: string } | null {
  const index = name.indexOf(".");
  if (index === -1) return null;
  const siteId = name.slice(0, index);
  const visitorId = name.slice(index + 1);
  return isValidSiteId(siteId) && isVisitorId(visitorId) ? { siteId, visitorId } : null;
}

/** Gives every browser an anonymous visitor id before it opens a site's chat. */
export const ensureVisitorCookie: MiddlewareHandler = async (c, next) => {
  const existing = readVisitorId(c.req.raw.headers);
  await next();
  if (existing) return;
  const response = new Response(c.res.body, c.res);
  response.headers.append("set-cookie", visitorCookie(crypto.randomUUID()));
  c.res = response;
};
