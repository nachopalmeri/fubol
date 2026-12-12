import type { Channel } from "./types";

/**
 * Sections nobody in the family watches. They only made the grid longer.
 * Matched against the section name, case-insensitively.
 */
const HIDDEN_SECTIONS = [
  "darts",
  "cricket",
  "afl",
  "hockey",
  "american football",
  "golf",
  "baseball",
  "mlb",
  "nhl",
  "nfl",
  "snooker",
];

export function isHiddenSection(group: string): boolean {
  const name = group.toLowerCase();
  return HIDDEN_SECTIONS.some((hidden) => name.includes(hidden));
}

/** Drops hidden sections and shows each channel once per section. */
export function tidyChannels(channels: Channel[]): Channel[] {
  const seen = new Set<string>();
  return channels.filter((channel) => {
    const group = channel.group ?? "";
    if (isHiddenSection(group)) return false;
    const key = `${group.toLowerCase()}|${(channel.name ?? "").trim().toLowerCase()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
