import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useEffect, useState } from "react";
import type { SiteListItem } from "../../worker/api/types";
import { AppHeader } from "../components/app-header";
import { HowItWorks } from "../components/how-it-works";
import { PageStatus } from "../components/page-status";
import { RecentSites } from "../components/recent-sites";
import { UrlHero } from "../components/url-hero";
import { apiErrorMessage, createSite, listSites } from "../lib/api";

// The landing page renders on the server so it shows at once. Only the recent sites list loads in the
// browser, behind its own placeholder, so nothing else waits for it.
export const Route = createFileRoute("/")({
  errorComponent: ({ error }) => <PageStatus error={error} />,
  component: Home,
});

// Paths resolve against this page's origin when clicked, so the demo shop works on any deployment.
const examples = [
  { label: "Agentify demo shop", url: "/demo-shop" },
  { label: "books.toscrape.com", url: "https://books.toscrape.com/" },
];

type RecentSitesState =
  | { status: "loading" }
  | { status: "loaded"; sites: SiteListItem[] }
  | { status: "failed" };

function useRecentSites() {
  const [state, setState] = useState<RecentSitesState>({ status: "loading" });
  useEffect(() => {
    let active = true;
    listSites().then(
      (sites) => active && setState({ status: "loaded", sites }),
      () => active && setState({ status: "failed" }),
    );
    return () => {
      active = false;
    };
  }, []);
  return state;
}

function Home() {
  const recent = useRecentSites();
  const navigate = Route.useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submitUrl(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await startSite(String(new FormData(event.currentTarget).get("url") ?? ""));
  }

  async function startSite(url: string) {
    if (busy) return;
    setError("");
    setBusy(true);
    try {
      const { siteId } = await createSite(url);
      await navigate({ to: "/sites/$siteId", params: { siteId } });
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen">
      <AppHeader />
      <main>
        <UrlHero
          onSubmit={submitUrl}
          onExample={(url) => startSite(new URL(url, window.location.origin).href)}
          examples={examples}
          error={error}
          busy={busy}
        />
        {recent.status === "failed" && (
          <p role="status" className="mx-auto max-w-6xl px-4 text-sm text-amber-200 sm:px-6 lg:px-8">
            Recent sites could not load. Try refreshing the page.
          </p>
        )}
        <RecentSites
          sites={recent.status === "loaded" ? recent.sites : recent.status === "loading" ? null : []}
        />
        <HowItWorks />
      </main>
    </div>
  );
}
