import { isBlockedHost } from "../../recipes/runner";

type RejectionReason = "invalid" | "scheme" | "credentials" | "private_host" | "port" | "site_mismatch";

export class UrlRejectedError extends Error {
  constructor(readonly reason: RejectionReason) {
    super(reason);
  }
}

export function normaliseSiteUrl(input: string): { url: string; origin: string } {
  const url = URL.parse(input.trim());
  if (!url) throw new UrlRejectedError("invalid");
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new UrlRejectedError("scheme");
  if (url.username || url.password) throw new UrlRejectedError("credentials");
  if (isBlockedHost(url.hostname)) throw new UrlRejectedError("private_host");
  if (url.port) throw new UrlRejectedError("port");
  url.hash = "";
  return { url: url.href, origin: url.origin };
}

export function siteIdForOrigin(origin: string): string {
  const url = new URL(origin);
  return (url.protocol === "http:" ? "http-" : "") + url.hostname.toLowerCase().replaceAll(".", "-");
}
