import type { Channel } from "./types";

/**
 * Sports nobody in the family watches. They only made the grid longer.
 * Matched against section names, and against channel names in mixed
 * sections such as "Live Now" or "Today".
 */
const HIDDEN_SPORTS = [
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

/** Words that give a channel's sport away even in a mixed section. */
const HIDDEN_NAME = /\b(darts|pdc|cricket|golf|snooker|nhl|nfl|mlb)\b/i;

export function isHiddenSection(group: string): boolean {
  const name = group.toLowerCase();
  return HIDDEN_SPORTS.some((hidden) => name.includes(hidden));
}

const nameKey = (channel: Channel): string => (channel.name ?? "").trim().toLowerCase();

/**
 * Drops hidden sports and shows each channel once per section. An event
 * listed under a hidden section ("Hockey") is also dropped from the mixed
 * sections, since the provider gives no sport there.
 */
export function tidyChannels(channels: Channel[]): Channel[] {
  const hiddenEvents = new Set(
    channels.filter((channel) => isHiddenSection(channel.group ?? "")).map(nameKey),
  );
  const seen = new Set<string>();
  return channels.filter((channel) => {
    const group = channel.group ?? "";
    const name = nameKey(channel);
    if (isHiddenSection(group) || hiddenEvents.has(name) || HIDDEN_NAME.test(name)) return false;
    // Same name from another source is a backup signal, not a repeat.
    const key = `${channel.sourceId}|${group.toLowerCase()}|${name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
