import type { CreateSiteResponse, SiteListItem, SiteResponse } from "../../worker/api/types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly reason?: string,
  ) {
    super(code);
    this.name = "ApiError";
  }
}

async function readResponse<T>(response: Response, success = response.ok): Promise<T> {
  if (success) return response.json() as Promise<T>;

  const body = (await response.json().catch(() => null)) as {
    error?: { code?: unknown; message?: unknown; reason?: unknown };
  } | null;
  const error = body?.error;
  if (typeof error?.code !== "string" || typeof error.message !== "string") {
    throw new ApiError(response.status, "unknown");
  }
  throw new ApiError(
    response.status,
    error.code,
    typeof error.reason === "string" ? error.reason : undefined,
  );
}

export async function createSite(url: string, fetchFn: typeof fetch = fetch): Promise<CreateSiteResponse> {
  const response = await fetchFn("/api/sites", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
  return readResponse<CreateSiteResponse>(response, response.status === 200 || response.status === 201);
}

export async function listSites(fetchFn: typeof fetch = fetch): Promise<SiteListItem[]> {
  const response = await fetchFn("/api/sites");
  const { sites } = await readResponse<{ sites: SiteListItem[] }>(response);
  return sites;
}

export async function getSite(siteId: string, fetchFn: typeof fetch = fetch): Promise<SiteResponse | null> {
  const response = await fetchFn(`/api/sites/${encodeURIComponent(siteId)}`);
  return response.status === 404 ? null : readResponse<SiteResponse>(response);
}

const fullUrlMessage = "Enter a full website address starting with http:// or https://.";
const genericMessage = "Something went wrong. Try again.";

export function apiErrorMessage(err: unknown): string {
  if (!(err instanceof ApiError)) return genericMessage;

  switch (err.code) {
    case "invalid_body":
      return fullUrlMessage;
    case "invalid_url":
      switch (err.reason) {
        case "credentials":
          return "Remove the sign-in details from the address.";
        case "port":
          return "Use the site's normal address without a port number.";
        case "invalid":
        case "scheme":
        case undefined:
          return fullUrlMessage;
        default:
          return genericMessage;
      }
    case "blocked_host":
      return "That address points to a private or local network, which Agentify cannot visit.";
    case "rate_limited":
      return "Too many requests from your network. Wait a minute and try again.";
    case "origin_changed":
      return "That site now answers from a different address. Submit the new address.";
    case "start_failed":
      return "Agentify could not start on that site. Try again in a moment.";
    default:
      return genericMessage;
  }
}
