import type { Fixture } from "./fixtures";

export interface OfficialOption {
  name: string;
  url: string;
}

/**
 * Where a match can be watched legally when Fubol has no channel for it.
 * Fubol does not carry Argentine premium channels, and River or Boca on a
 * Sunday is exactly the match the family looks for, so the agenda points to
 * the rights holders instead of a dead "sin señal".
 *
 * Only rights confirmed for the 2026 season are listed; a feed's own TV data
 * wins when it has any.
 */
const BY_LEAGUE: Array<{ pattern: RegExp; options: OfficialOption[] }> = [
  {
    pattern: /liga profesional|torneo betano/i,
    options: [
      { name: "TNT Sports", url: "https://www.tntsports.com.ar/" },
      { name: "ESPN Premium", url: "https://www.espn.com.ar/" },
    ],
  },
];

const BY_STATION: Array<{ pattern: RegExp; option: OfficialOption }> = [
  { pattern: /tnt/i, option: { name: "TNT Sports", url: "https://www.tntsports.com.ar/" } },
  { pattern: /espn/i, option: { name: "ESPN", url: "https://www.espn.com.ar/" } },
  { pattern: /disney/i, option: { name: "Disney+", url: "https://www.disneyplus.com/es-ar" } },
  { pattern: /tyc/i, option: { name: "TyC Sports", url: "https://www.tycsports.com/" } },
  { pattern: /telefe/i, option: { name: "Telefe", url: "https://mitelefe.com/" } },
  { pattern: /tv p[uú]blica/i, option: { name: "TV Pública", url: "https://www.tvpublica.com.ar/" } },
];

export function officialOptions(fixture: Pick<Fixture, "league" | "tv">): OfficialOption[] {
  const fromStations = (fixture.tv ?? [])
    .map((station) => BY_STATION.find((entry) => entry.pattern.test(station))?.option)
    .filter((option): option is OfficialOption => Boolean(option));
  const list = fromStations.length
    ? fromStations
    : (BY_LEAGUE.find((entry) => entry.pattern.test(fixture.league))?.options ?? []);
  return list.filter((option, index) => list.findIndex((other) => other.name === option.name) === index);
}
