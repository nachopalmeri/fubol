/**
 * Which language a live copy is narrated in, from what the provider tells us.
 *
 * The family wants the match "con relato en español". Providers say it in
 * different places: the stream's name or title ("Spanish", "ESP", "Latino",
 * a flag), the channel or source name ("ESPN Deportes", "TV abierta
 * Argentina"), or the HLS master's audio tracks (LANGUAGE="spa"). Nothing
 * here guesses from the teams: a Spanish club on a British feed is English.
 */
export type Lang = "es" | "en" | "pt" | "it" | "de" | "fr";

const RULES: [Lang, RegExp][] = [
  [
    "es",
    /\b(spanish|espa(n|ñ)ol|castellano|latino|latam|deportes|(es|esp|spa|arg|mex|mx|ar)\s*[:|\]-])|\[(es|esp|spa)\]|\((es|esp|spa)\)|🇪🇸|🇦🇷|🇲🇽|🇨🇴|🇨🇱|🇺🇾|🇵🇪|argentin|españa|espana|spain|dazn laliga|gol tv|bein sports (la liga|ñ|xtra ñ)|tudn|tyc|win sports|movistar|univision|telemundo|el trece|telefe|am(é|e)rica tv|tv p(ú|u)blica|deportv|hispanic|(\b|_)(es|spa)$/i,
  ],
  ["pt", /\b(portugu(e|ê)s|brasil|brazil|(pt|br)\s*[:|\]-])|🇧🇷|🇵🇹|sportv|premiere/i],
  ["it", /\b(italian[oa]?|(it|ita)\s*[:|\]-])|🇮🇹|sky sport (calcio|uno)|dazn it/i],
  ["de", /\b(german|deutsch|(de|ger)\s*[:|\]-])|🇩🇪/i],
  ["fr", /\b(french|fran(c|ç)ais|(fr|fra)\s*[:|\]-])|🇫🇷|bein sports [0-9] fr/i],
  ["en", /\b(english|(en|eng|uk|us|ca|au)\s*[:|\]-])|🇬🇧|🇺🇸|sky sports|tnt sports uk|bt sport|tsn|espn(?! deportes)|fox sports(?! argentina)/i],
];

export function detectLanguage(...texts: (string | undefined | null)[]): Lang | null {
  const text = texts.filter(Boolean).join(" ");
  if (!text.trim()) return null;
  for (const [lang, rule] of RULES) if (rule.test(text)) return lang;
  return null;
}

/** ISO 639-1/2 codes from #EXT-X-MEDIA LANGUAGE to our short form. */
export function normalizeLangCode(code: string | undefined | null): Lang | null {
  const value = (code ?? "").toLowerCase().split(/[-_]/)[0] ?? "";
  if (["es", "spa", "esp"].includes(value)) return "es";
  if (["en", "eng"].includes(value)) return "en";
  if (["pt", "por"].includes(value)) return "pt";
  if (["it", "ita"].includes(value)) return "it";
  if (["de", "deu", "ger"].includes(value)) return "de";
  if (["fr", "fra", "fre"].includes(value)) return "fr";
  return null;
}

/** Audio languages a master playlist offers, in order. */
export function audioLanguages(masterText: string): Lang[] {
  const out: Lang[] = [];
  for (const line of masterText.split(/\r?\n/)) {
    if (!line.startsWith("#EXT-X-MEDIA:") || !/TYPE=AUDIO/i.test(line)) continue;
    const lang = normalizeLangCode(line.match(/LANGUAGE="([^"]+)"/i)?.[1]) ?? detectLanguage(line.match(/NAME="([^"]+)"/i)?.[1]);
    if (lang && !out.includes(lang)) out.push(lang);
  }
  return out;
}

export const LANG_LABEL: Record<Lang, string> = {
  es: "Relato en español",
  en: "En inglés",
  pt: "En portugués",
  it: "En italiano",
  de: "En alemán",
  fr: "En francés",
};
