export interface Monogram {
  letter: string;
  hue: number;
}

/** A stable letter and hue for a site, so each one gets its own tile without loading its favicon. */
export function monogram(name: string, origin: string): Monogram {
  const host = URL.parse(origin)?.hostname.replace(/^www\./, "") ?? origin;
  const letter = (name.match(/[\p{L}\p{N}]/u)?.[0] ?? host.match(/[\p{L}\p{N}]/u)?.[0] ?? "?").toUpperCase();

  let hash = 0;
  for (const char of host) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return { letter, hue: hash % 360 };
}
