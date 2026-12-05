import { createFileRoute } from "@tanstack/react-router";
import { type FormEvent, useState } from "react";
import { AppHeader } from "../components/app-header";
import { HowItWorks } from "../components/how-it-works";
import { PageStatus } from "../components/page-status";
import { RecentSites } from "../components/recent-sites";
import { UrlHero } from "../components/url-hero";
import { apiErrorMessage, createSite, listSites } from "../lib/api";

export const Route = createFileRoute("/")({
  ssr: false,
  loader: async () => {
    try {
      return { sites: await listSites(), recentSitesFailed: false };
    } catch {
      return { sites: [], recentSitesFailed: true };
    }
  },
  errorComponent: ({ error }) => <PageStatus error={error} />,
  pendingComponent: () => <PageStatus />,
  component: Home,
});

function Home() {
  const { sites, recentSitesFailed } = Route.useLoaderData();
  const navigate = Route.useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const examples = [
    { label: "Agentify demo shop", url: `${window.location.origin}/demo-shop` },
    { label: "books.toscrape.com", url: "https://books.toscrape.com/" },
  ];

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
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <AppHeader />
      <main>
        <UrlHero onSubmit={submitUrl} onExample={startSite} examples={examples} error={error} busy={busy} />
        {recentSitesFailed && (
          <p role="status" className="mx-auto max-w-6xl px-4 text-sm text-slate-600 sm:px-6 lg:px-8">
            Recent sites could not load. Try refreshing the page.
          </p>
        )}
        <RecentSites sites={sites} />
        <HowItWorks />
      </main>
    </div>
  );
}
