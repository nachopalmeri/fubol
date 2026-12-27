/**
 * Provider channel names come as "(FHD) : SKY SPORTS NEWS HQ" or
 * "US : ESPN HD". The grid shows "Sky Sports News HQ" with the quality and
 * country as small tags instead. Display only: ids and matching keep the
 * original name.
 */
export interface ChannelLabel {
  name: string;
  quality?: string;
  region?: string;
}

const QUALITY = /\b(4K|UHD|FHD|HD|SD)\b/i;

/** Acronyms that stay in capitals; words with digits (F1, 502) stay too. */
const ACRONYMS = new Set([
  "ESPN", "TSN", "HQ", "UFC", "BT", "TNT", "NBA", "DAZN", "BBC", "ITV", "TV", "US", "UK",
  "PDC", "MLS", "LPF", "TYC", "ATP", "WTA", "WWE", "NBC", "CBS", "ABC", "BEIN", "RTL",
]);

function titleCase(text: string): string {
  if (text !== text.toUpperCase()) return text;
  return text
    .split(" ")
    .map((word) => (ACRONYMS.has(word) || /\d/.test(word)
      ? word
      : word.charAt(0) + word.slice(1).toLowerCase()))
    .join(" ");
}

export function channelLabel(raw: string): ChannelLabel {
  let name = raw.trim();
  let quality: string | undefined;
  let region: string | undefined;

  const prefix = name.match(/^\(?([A-Za-z0-9]{2,4})\)?\s*:\s*(.+)$/);
  if (prefix) {
    const tag = prefix[1]!.toUpperCase();
    if (QUALITY.test(tag)) quality = tag;
    else region = tag;
    name = prefix[2]!.trim();
  }
  const trailing = name.match(/\s+(4K|UHD|FHD|HD|SD)$/i);
  if (trailing) {
    quality ??= trailing[1]!.toUpperCase();
    name = name.slice(0, trailing.index).trim();
  }
  return { name: titleCase(name) || raw, quality, region };
}

/** Section names the provider sends in English, as the family reads them. */
const SECTION_NAMES: Record<string, string> = {
  "live now": "En vivo ahora",
  today: "Hoy",
  football: "Fútbol",
  soccer: "Fútbol",
  basketball: "Básquet",
  tennis: "Tenis",
  rugby: "Rugby",
  "motor sports": "Automovilismo",
  motorsport: "Automovilismo",
  "fight (ufc, boxing)": "Combate (UFC, boxeo)",
  boxing: "Boxeo",
  volleyball: "Vóley",
  handball: "Handball",
  "live events": "Eventos en vivo",
  "live and upcoming": "En vivo y próximos",
  sports: "Deportes",
  general: "TV abierta",
  undefined: "Otros",
};

export function sectionLabel(group: string): string {
  const key = group.trim().toLowerCase();
  // Country catalogs name their section after the addon ("TvVoo • Spain").
  if (/\b(spain|españa|espana)\b/.test(key)) return "España";
  return SECTION_NAMES[key] ?? group;
}

/** "Fútbol · Sports Streams", without repeating a section the source name already says. */
export function metaLine(group: string, sourceName: string): string {
  const section = sectionLabel(group);
  const source = sourceName.trim();
  return source.toLowerCase().includes(section.toLowerCase()) ? source : `${section} · ${source}`;
}
