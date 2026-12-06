import { useState } from "react";
import { monogram } from "../lib/monogram";

const sizes = {
  sm: { tile: "size-8 rounded-lg text-sm", icon: "size-[1.125rem]" },
  md: { tile: "size-10 rounded-xl text-base", icon: "size-6" },
  lg: { tile: "size-12 rounded-xl text-xl sm:size-14 sm:rounded-2xl sm:text-2xl", icon: "size-7 sm:size-8" },
};

/** The site's own /favicon.ico, if its origin parses. */
function faviconUrl(origin: string) {
  const url = URL.parse("/favicon.ico", origin);
  return url && (url.protocol === "https:" || url.protocol === "http:") ? url.href : null;
}

/**
 * The site's favicon, read straight from the site, on a light tile. Until it loads, or when the site has
 * none, a monogram tinted from the host stands in, so every site still gets a distinct tile.
 */
export function SiteTile({
  name,
  origin,
  size = "md",
}: {
  name: string;
  origin: string;
  size?: keyof typeof sizes;
}) {
  const { letter, hue } = monogram(name, origin);
  const src = faviconUrl(origin);
  const [icon, setIcon] = useState<"loading" | "shown" | "missing">(src ? "loading" : "missing");
  const shown = icon === "shown";

  return (
    <span
      aria-hidden="true"
      style={
        shown
          ? undefined
          : {
              backgroundColor: `oklch(0.3 0.07 ${hue})`,
              color: `oklch(0.9 0.12 ${hue})`,
              boxShadow: `inset 0 0 0 1px oklch(0.6 0.12 ${hue} / 0.35), inset 0 1px 0 oklch(1 0 0 / 0.12)`,
            }
      }
      className={`relative flex shrink-0 items-center justify-center overflow-hidden font-display font-semibold leading-none ${sizes[size].tile} ${shown ? "bg-ink-100 shadow-[inset_0_0_0_1px_oklch(1_0_0/0.25),0_1px_2px_oklch(0_0_0/0.4)]" : ""}`}
    >
      {!shown && letter}
      {src && icon !== "missing" && (
        <img
          src={src}
          alt=""
          referrerPolicy="no-referrer"
          decoding="async"
          // Some sites answer /favicon.ico with a blank pixel; treat anything that small as missing.
          onLoad={(event) => setIcon(event.currentTarget.naturalWidth >= 8 ? "shown" : "missing")}
          onError={() => setIcon("missing")}
          className={shown ? `${sizes[size].icon} object-contain` : "absolute size-px opacity-0"}
        />
      )}
    </span>
  );
}
