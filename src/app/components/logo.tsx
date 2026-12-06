/**
 * The Agentify mark: three lines of a page, the middle one running out into a tool node.
 * Drawn on a 32 unit grid so it stays crisp at favicon size.
 */
export function LogoMark({ className = "size-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden="true" className={className}>
      <rect x="1" y="1" width="30" height="30" rx="9" className="fill-phosphor-300" />
      <path d="M8 10.5h9M8 21.5h7" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M8 16h11.5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="22.5" cy="16" r="3.4" stroke="currentColor" strokeWidth="2.4" />
    </svg>
  );
}

/** The mark as a data URI, for the favicon. */
export const LOGO_FAVICON = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" fill="none"><rect x="1" y="1" width="30" height="30" rx="9" fill="#c4f26a"/><g stroke="#0d1211" stroke-width="2.4" stroke-linecap="round"><path d="M8 10.5h9M8 21.5h7M8 16h11.5"/><circle cx="22.5" cy="16" r="3.4"/></g></svg>`,
)}`;
