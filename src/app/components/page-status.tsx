import { apiErrorMessage } from "../lib/api";
import { AppHeader } from "./app-header";

export function PageStatus({ error }: { error?: unknown }) {
  const failed = error !== undefined;
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <AppHeader />
      <main className="mx-auto max-w-6xl px-4 py-16 text-center sm:px-6 lg:px-8">
        <p role={failed ? "alert" : "status"}>{failed ? apiErrorMessage(error) : "Loading..."}</p>
      </main>
    </div>
  );
}
