import { cacheGet, cacheSet } from "../cache";
import { detectLanguage } from "./language";
import { env } from "../env";
import { getSetting } from "../state/settings";
import { fetchJson, fetchText } from "../http";
import { logger } from "../logger";
import { normalizeChannelName } from "./sources";
import type { Channel } from "./types";

export type FixtureStatus = "scheduled" | "live" | "finished" | "postponed";

/**
 * A football match plus stoppage, half time and the walk off is comfortably
 * over two hours; a cup tie with extra time and penalties runs past three. The
 * old fixed 130-minute window marked those as finished while they were still
 * being played, so they vanished from "Ahora en cancha".
 */
const LEAGUE_DURATION_MIN = 150;
const CUP_DURATION_MIN = 210;

/** Nobody opens the app four minutes before kickoff. */
const PRE_KICKOFF_MIN = 25;

/** How long a "not started" from the feed is believed after kickoff passes. */
const STALE_STATUS_GRACE_MIN = 15;

export interface Fixture {
  id: string;
  title: string;
  home: string;
  away: string;
  league: string;
  kickoff: number;
  status: FixtureStatus;
  /**
   * Status string exactly as the feed sent it. Kept so the status can be
   * re-derived later without throwing away what the upstream knew: the list
   * helpers used to recompute from the clock alone and reported postponed
   * matches as live.
   */
  rawStatus?: string;
  source: "espn" | "thesportsdb" | "ics" | "channel";
  venue?: string;
  homeLogo?: string;
  awayLogo?: string;
  /** Match minute while it is being played ("67'"), when the feed knows it. */
  clock?: string;
  tv?: string[];
  score?: string;
  art?: string;
}

interface TsdbEvent {
  idEvent?: string;
  strTimestamp?: string;
  strEvent?: string;
  strHomeTeam?: string;
  strAwayTeam?: string;
  strLeague?: string;
  strSport?: string;
  strTVStation?: string;
  strVenue?: string;
  strThumb?: string;
  strStatus?: string;
  intHomeScore?: string | number | null;
  intAwayScore?: string | number | null;
}

const ARGENTINE =
  /argentin|liga profesional|primera nacional|primera b|primera c|federal a|federal b|copa argentina|supercopa argentina|torneo betano/i;
const CUPS =
  /libertadores|sudamericana|recopa|copa am[eé]rica|eliminatoria|world cup|mundial|finalissima|conmebol/i;
const INTERNATIONAL =
  /premier league|la liga|serie a|bundesliga|ligue 1|champions league|europa league|conference league|eredivisie|primeira liga|mls/i;

const DAY_MS = 86_400_000;

function dateKeyInTz(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "01";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/**
 * Upstream status codes, matched on whole tokens. The previous patterns were
 * bare substrings: `/ns/` and `/ft/` matched inside unrelated words, and
 * `/pen/` matched "Pending", so a pending match could read as finished.
 */
const STATUS_FINISHED = /^(ft|aet|pen|awd|wo)$/i;
const STATUS_FINISHED_WORDS = /\b(match finished|finished|full[- ]time|after extra time|after penalties)\b/i;
const STATUS_SCHEDULED = /^(ns|tbd|tba)$/i;
const STATUS_SCHEDULED_WORDS = /\b(not started|scheduled|to be decided)\b/i;
const STATUS_POSTPONED = /\b(postp|postponed|cancelled|canceled|suspended|abandoned|susp)\b/i;
const STATUS_LIVE_WORDS = /\b(1h|2h|ht|et|half[- ]time|in play|live|playing)\b/i;

function matchDurationMin(league: string | undefined): number {
  return league && CUPS.test(league) ? CUP_DURATION_MIN : LEAGUE_DURATION_MIN;
}

/**
 * Derives a status from the upstream value when there is one, and only falls
 * back to the clock when there is not. The clock alone cannot tell a postponed
 * match from one in progress, and it used to report both as live.
 */
function statusFor(
  kickoff: number,
  rawStatus: string | undefined,
  now = Date.now(),
  league?: string,
): FixtureStatus {
  const raw = rawStatus?.trim();
  if (raw) {
    if (STATUS_POSTPONED.test(raw)) return "postponed";
    if (STATUS_FINISHED.test(raw) || STATUS_FINISHED_WORDS.test(raw)) return "finished";
    if (STATUS_LIVE_WORDS.test(raw)) return "live";
    if (STATUS_SCHEDULED.test(raw) || STATUS_SCHEDULED_WORDS.test(raw)) {
      // TheSportsDB's free tier never updates a match once it starts, so "NS"
      // an hour past kickoff means "we stopped looking", not "it has not
      // started". After a grace period the clock wins; inside it the feed is
      // believed, which covers a genuinely delayed kickoff.
      if (now < kickoff + STALE_STATUS_GRACE_MIN * 60_000) return "scheduled";
      if (now <= kickoff + matchDurationMin(league) * 60_000) return "live";
      return "finished";
    }
  }
  const endsAt = kickoff + matchDurationMin(league) * 60_000;
  if (now >= kickoff - PRE_KICKOFF_MIN * 60_000 && now <= endsAt) return "live";
  if (now > endsAt) return "finished";
  return "scheduled";
}

function parseKickoff(value: string | undefined): number | null {
  if (!value) return null;
  const normalized = /Z$|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

function fixtureFromTsdb(event: TsdbEvent): Fixture | null {
  if (!event.strEvent || !event.strTimestamp) return null;
  const kickoff = parseKickoff(event.strTimestamp);
  if (!kickoff) return null;
  const league = event.strLeague ?? "Fútbol";
  const includeInternational = process.env.FUBOL_INCLUDE_INTERNATIONAL !== "0";
  if (!ARGENTINE.test(league) && !CUPS.test(league) && !(includeInternational && INTERNATIONAL.test(league))) {
    return null;
  }
  const home = event.strHomeTeam ?? event.strEvent.split(/\s+vs\.?\s+/i)[0] ?? "";
  const away = event.strAwayTeam ?? event.strEvent.split(/\s+vs\.?\s+/i)[1] ?? "";
  const tv = (event.strTVStation ?? "")
    .split(/[,|/]/)
    .map((item) => item.trim())
    .filter(Boolean);
  const score =
    event.intHomeScore !== null &&
    event.intHomeScore !== undefined &&
    event.intAwayScore !== null &&
    event.intAwayScore !== undefined
      ? `${event.intHomeScore}-${event.intAwayScore}`
      : undefined;
  return {
    id: `tsdb:${event.idEvent ?? `${home}-${away}-${kickoff}`}`,
    title: event.strEvent,
    home: home.trim(),
    away: away.trim(),
    league: league.trim(),
    kickoff,
    status: statusFor(kickoff, event.strStatus, Date.now(), league),
    rawStatus: event.strStatus?.trim() || undefined,
    source: "thesportsdb",
    venue: event.strVenue || undefined,
    tv: tv.length ? tv : undefined,
    score,
    art: event.strThumb || undefined,
  };
}

// Several viewers can open the same schedule before the first response
// populates the TTL cache. Share only that lookup, including its fallback.
const pendingScores = new Map<string, Promise<Fixture[]>>();

async function scoreboard(key: string, load: () => Promise<Fixture[]>): Promise<Fixture[]> {
  const cached = cacheGet<Fixture[]>(key);
  if (cached) return cached;
  const pending = pendingScores.get(key);
  if (pending) return structuredClone(await pending);
  const request = load();
  pendingScores.set(key, request);
  try {
    return await request;
  } finally {
    pendingScores.delete(key);
  }
}

function fetchTsdbDay(date: string): Promise<Fixture[]> {
  const cacheKey = `fixtures:tsdb:${date}`;
  return scoreboard(cacheKey, () => loadTsdbDay(date, cacheKey));
}

async function loadTsdbDay(date: string, cacheKey: string): Promise<Fixture[]> {
  const key = process.env.SPORTSDB_KEY?.trim() || "123";
  const url = `https://www.thesportsdb.com/api/v1/json/${encodeURIComponent(key)}/eventsday.php?d=${date}&s=Soccer`;
  try {
    const { data } = await fetchJson<{ events?: TsdbEvent[] | null }>(url, { timeoutMs: 12_000 });
    const fixtures = (data.events ?? [])
      .map(fixtureFromTsdb)
      .filter((fixture): fixture is Fixture => fixture !== null);
    cacheSet(cacheKey, fixtures, 10 * 60_000);
    cacheSet(`fixtures:stale:${date}`, fixtures, 7 * 86_400_000);
    return fixtures;
  } catch (error) {
    const stale = cacheGet<Fixture[]>(`fixtures:stale:${date}`);
    logger.warn("fixtures_failed", { date, stale: Boolean(stale), error });
    return stale ?? [];
  }
}

/* ------------------------------- ESPN ------------------------------- */

/**
 * ESPN's public scoreboard is free, needs no key, and lists every match of a
 * league for a day with live status, score, crests and Spanish names. It
 * replaced TheSportsDB as the main agenda: that free key returns three
 * matches per day for the whole world, so Argentine football almost never
 * showed up.
 */
const ESPN_AR_LEAGUES = [
  "arg.1",
  "arg.2",
  "arg.copa",
  "arg.supercopa",
  "conmebol.libertadores",
  "conmebol.sudamericana",
  "conmebol.recopa",
  "fifa.worldq.conmebol",
  "fifa.world",
];
const ESPN_INTERNATIONAL_LEAGUES = [
  "uefa.champions",
  "uefa.europa",
  "uefa.europa.conf",
  "eng.1",
  "esp.1",
  "ita.1",
  "ger.1",
  "fra.1",
  "eng.2",
  "fifa.cwc",
];

interface EspnCompetitor {
  homeAway?: "home" | "away";
  score?: string;
  team?: { displayName?: string; shortDisplayName?: string; logo?: string; logos?: Array<{ href?: string }> };
}

export interface EspnEvent {
  id?: string;
  date?: string;
  name?: string;
  status?: { type?: { state?: string; name?: string; completed?: boolean } };
  competitions?: Array<{
    venue?: { fullName?: string };
    competitors?: EspnCompetitor[];
    broadcasts?: Array<{ names?: string[] }>;
    status?: { displayClock?: string; type?: { state?: string; name?: string; completed?: boolean } };
  }>;
}

/** ESPN reports pre / in / post; the agenda speaks the TheSportsDB codes. */
function espnRawStatus(type: { state?: string; name?: string; completed?: boolean } | undefined): string | undefined {
  if (!type) return undefined;
  if (/postpon|cancel|suspend|abandon|delay/i.test(type.name ?? "")) return "Postponed";
  if (type.state === "post" || type.completed) return "FT";
  if (type.state === "in") return "live";
  if (type.state === "pre") return "NS";
  return undefined;
}

export function fixtureFromEspn(event: EspnEvent, league: string): Fixture | null {
  const competition = event.competitions?.[0];
  const kickoff = event.date ? Date.parse(event.date) : NaN;
  if (!competition || Number.isNaN(kickoff)) return null;
  const home = competition.competitors?.find((team) => team.homeAway === "home");
  const away = competition.competitors?.find((team) => team.homeAway === "away");
  const homeName = home?.team?.displayName?.trim();
  const awayName = away?.team?.displayName?.trim();
  if (!homeName || !awayName) return null;
  const rawStatus = espnRawStatus(competition.status?.type ?? event.status?.type);
  const started = rawStatus === "live" || rawStatus === "FT";
  const tv = (competition.broadcasts ?? []).flatMap((item) => item.names ?? []).filter(Boolean);
  return {
    id: `espn:${event.id ?? `${homeName}-${awayName}-${kickoff}`}`,
    title: `${homeName} vs ${awayName}`,
    home: homeName,
    away: awayName,
    league,
    kickoff,
    status: statusFor(kickoff, rawStatus, Date.now(), league),
    rawStatus,
    source: "espn",
    venue: competition.venue?.fullName || undefined,
    tv: tv.length ? tv : undefined,
    score: started && home?.score != null && away?.score != null ? `${home.score}-${away.score}` : undefined,
    homeLogo: home?.team?.logo || teamLogo(home),
    awayLogo: away?.team?.logo || teamLogo(away),
    clock: rawStatus === "live" ? competition.status?.displayClock || undefined : undefined,
  };
}

function teamLogo(competitor: EspnCompetitor | undefined): string | undefined {
  return competitor?.team?.logos?.[0]?.href || undefined;
}

/**
 * The family's clubs, as ESPN team ids. River (16) by default; FUBOL_TEAMS
 * takes a comma-separated list ("16,5" adds Boca).
 */
function favoriteTeamIds(): string[] {
  const raw = process.env.FUBOL_TEAMS?.trim() || "16";
  return raw.split(",").map((id) => id.trim()).filter((id) => /^\d+$/.test(id));
}

/**
 * Next (or current) match of each favourite club, from ESPN's team schedule.
 * The agenda only looks two days ahead; River's next match is usually on the
 * weekend, so it gets its own lookup.
 */
export async function getFavoriteFixtures(): Promise<Fixture[]> {
  const results = await Promise.all(
    favoriteTeamIds().map(async (id) => {
      const cacheKey = `fixtures:espn:team:${id}`;
      const cached = cacheGet<Fixture | null>(cacheKey);
      if (cached !== undefined) return cached;
      const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/arg.1/teams/${id}/schedule?fixture=true&lang=es&region=ar`;
      try {
        const { data } = await fetchJson<{ events?: Array<EspnEvent & { league?: { name?: string } }> }>(url, {
          timeoutMs: 8_000,
        });
        const next =
          (data.events ?? [])
            .map((event) => fixtureFromEspn(event, event.league?.name?.trim() || "Fútbol"))
            .filter((fixture): fixture is Fixture => fixture !== null)
            .filter((fixture) => fixture.status !== "finished")
            .sort((a, b) => a.kickoff - b.kickoff)[0] ?? null;
        cacheSet(cacheKey, next, 10 * 60_000);
        return next;
      } catch (error) {
        logger.warn("fixtures_team_failed", { id, error });
        return null;
      }
    }),
  );
  return results.filter((fixture): fixture is Fixture => fixture !== null);
}

function fetchEspnLeagueDay(slug: string, date: string): Promise<Fixture[]> {
  const day = date.replaceAll("-", "");
  const cacheKey = `fixtures:espn:${slug}:${day}`;
  return scoreboard(cacheKey, () => loadEspnLeagueDay(slug, date, cacheKey));
}

async function loadEspnLeagueDay(slug: string, date: string, cacheKey: string): Promise<Fixture[]> {
  const day = date.replaceAll("-", "");
  const url = `https://site.api.espn.com/apis/site/v2/sports/soccer/${slug}/scoreboard?dates=${day}&lang=es&region=ar`;
  try {
    const { data } = await fetchJson<{ leagues?: Array<{ name?: string }>; events?: EspnEvent[] }>(url, {
      timeoutMs: 10_000,
    });
    const league = data.leagues?.[0]?.name?.trim() || "Fútbol";
    const fixtures = (data.events ?? [])
      .map((event) => fixtureFromEspn(event, league))
      .filter((fixture): fixture is Fixture => fixture !== null);
    cacheSet(cacheKey, fixtures, 5 * 60_000);
    cacheSet(`${cacheKey}:stale`, fixtures, 7 * 86_400_000);
    return fixtures;
  } catch (error) {
    const stale = cacheGet<Fixture[]>(`${cacheKey}:stale`);
    logger.warn("fixtures_espn_failed", { slug, date, stale: Boolean(stale), error });
    return stale ?? [];
  }
}

async function fetchEspnDay(date: string): Promise<Fixture[]> {
  const includeInternational = process.env.FUBOL_INCLUDE_INTERNATIONAL !== "0";
  const slugs = includeInternational ? [...ESPN_AR_LEAGUES, ...ESPN_INTERNATIONAL_LEAGUES] : ESPN_AR_LEAGUES;
  const days = await Promise.all(slugs.map((slug) => fetchEspnLeagueDay(slug, date)));
  return days.flat();
}

/* ------------------------------- ICS ------------------------------- */

interface IcsFeed {
  name: string;
  url: string;
}

async function icsFeeds(): Promise<IcsFeed[]> {
  const feeds: IcsFeed[] = [];
  const fromEnv = process.env.FUBOL_ICS_URLS?.split(",").map((url) => url.trim()).filter(Boolean) ?? [];
  for (const url of fromEnv) feeds.push({ name: "Calendario", url });
  const stored = await getSetting("fixtures.ics");
  if (stored) {
    try {
      const parsed = JSON.parse(stored) as IcsFeed[];
      for (const feed of parsed) {
        if (feed?.url && !feeds.some((item) => item.url === feed.url)) feeds.push(feed);
      }
    } catch {
      // ignore malformed setting
    }
  }
  return feeds;
}

function unfoldIcs(text: string): string[] {
  const raw = text.replace(/\r\n/g, "\n").replace(/\n[ \t]/g, "").split("\n");
  return raw;
}

function parseIcsDate(value: string, timeZone: string): number | null {
  const match = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?(Z)?$/);
  if (!match) return null;
  const [, year, month, day, hour = "00", minute = "00", second = "00", utc] = match;
  const parts = {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
  };
  if (utc) {
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  }
  // Convert wall-clock time in the configured zone to UTC using the zone offset.
  const guess = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const formatted = formatter.formatToParts(new Date(guess));
  const get = (type: string) => Number(formatted.find((part) => part.type === type)?.value ?? 0);
  const asZoned = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
  const offset = asZoned - guess;
  return guess - offset;
}

function parseIcs(text: string, timeZone: string): Fixture[] {
  const lines = unfoldIcs(text);
  const fixtures: Fixture[] = [];
  let event: Record<string, string> | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      event = {};
      continue;
    }
    if (line === "END:VEVENT") {
      if (event) {
        const summary = event.SUMMARY ?? "";
        const start = event.DTSTART ? parseIcsDate(event.DTSTART, timeZone) : null;
        if (summary && start) {
          const [home = summary, away = ""] = summary.split(/\s+(?:vs\.?|v\.?|-)\s+/i);
          fixtures.push({
            id: `ics:${event.UID ?? `${summary}-${start}`}`,
            title: summary,
            home: home.trim(),
            away: away.trim(),
            league: event.CATEGORIES ?? "Calendario",
            kickoff: start,
            status: statusFor(start, event.STATUS, Date.now(), event.CATEGORIES),
            rawStatus: event.STATUS?.trim() || undefined,
            source: "ics",
            venue: event.LOCATION || undefined,
          });
        }
      }
      event = null;
      continue;
    }
    if (!event) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const rawKey = line.slice(0, colon);
    const key = rawKey.split(";")[0] ?? rawKey;
    event[key] = line.slice(colon + 1).trim();
  }
  return fixtures;
}

async function fetchIcsFixtures(): Promise<Fixture[]> {
  const feeds = await icsFeeds();
  const results = await Promise.allSettled(
    feeds.map(async (feed) => {
      const cacheKey = `fixtures:ics:${feed.url}`;
      const cached = cacheGet<Fixture[]>(cacheKey);
      if (cached) return cached;
      const { text } = await fetchText(feed.url, { timeoutMs: 12_000, maxBytes: 2_000_000 });
      const parsed = parseIcs(text, env.timezone);
      cacheSet(cacheKey, parsed, 30 * 60_000);
      return parsed;
    }),
  );
  return results.flatMap((result) => (result.status === "fulfilled" ? result.value : []));
}

/* ------------------------ Fixtures from channels ------------------------ */

/**
 * Live catalogs list individual matches as channels, named "Home vs Away".
 * Those entries are the only football the app can actually open, yet the
 * agenda used to be built solely from TheSportsDB — whose free key returned
 * three Argentine matches for an entire Sunday while the channel list held
 * twenty-one playable ones. The agenda now also reflects what is playable.
 */
const VERSUS = /\s+(?:vs\.?|v\.?|-|x)\s+/i;

/** Channel names that are a station, not a match. */
const NOT_A_MATCH =
  /\b(sky|espn|fox|tnt|tyc|dazn|bein|sport(s)?|premier|golf|tennis|cricket|news|hd|fhd|uhd|canal|tv)\b\s*$/i;

/**
 * Only groups that mean football. A generic "Live Now" catalog mixes NFL, NBA,
 * NHL and rugby into the same list, and this is a football agenda: those
 * entries stay reachable through the channel browser instead.
 */
const FOOTBALL_GROUP = /f[uú]tbol|football|soccer|calcio|liga|premier|libertadores|champions|copa|eredivisie|bundesliga|ligue/i;

/** Groups that name a different sport outright. */
const OTHER_SPORT_GROUP =
  /\b(nfl|nba|nhl|mlb|ncaa[a-z]*|rugby|tennis|golf|cricket|boxing|fight|ufc|mma|motogp|motor ?sports?|f1|formula|basket(ball)?|hockey|baseball|american football|darts|afl|snooker|cycling|nascar|wwe)\b/i;

/** Catch-all groups that mix every sport ("Today", "Live Now"). */
const GENERIC_GROUP = /^(today|hoy|live now|en vivo|live|events?|eventos|canales|addon|all|todos)$/i;

export function groupIsOtherSport(group: string | undefined): boolean {
  return Boolean(group && OTHER_SPORT_GROUP.test(group));
}

export function groupIsFootball(group: string | undefined): boolean {
  if (!group) return false;
  if (OTHER_SPORT_GROUP.test(group)) return false;
  return FOOTBALL_GROUP.test(group);
}

/**
 * Franchise nicknames from the North American leagues and rugby, used to keep
 * their fixtures out of a football agenda when the catalog group does not say
 * which sport it is. Restricting the agenda to football-named groups alone
 * also dropped real matches — Juventus vs Napoli sat in a mixed "Live Now"
 * list — so the match name gets a say too.
 *
 * MLS clubs are deliberately absent: they play football.
 */
const OTHER_SPORT_TEAMS = new RegExp(
  "\\b(" +
    // NFL
    "bills|ravens|bengals|titans|cowboys|cardinals|lions|vikings|jaguars|colts|jets|raiders|" +
    "steelers|browns|buccaneers|falcons|rams|chargers|broncos|chiefs|dolphins|patriots|" +
    "packers|bears|saints|seahawks|49ers|giants|eagles|commanders|texans|panthers|" +
    // NBA
    "magic|celtics|pacers|nets|lakers|knicks|bulls|heat|spurs|mavericks|nuggets|warriors|" +
    "clippers|grizzlies|pelicans|timberwolves|trail blazers|thunder|jazz|suns|kings|hornets|" +
    "cavaliers|pistons|raptors|76ers|bucks|hawks|wizards|rockets|" +
    // NHL
    "capitals|flyers|mammoth|bruins|canadiens|maple leafs|senators|sabres|penguins|" +
    "blackhawks|red wings|avalanche|golden knights|kraken|oilers|flames|canucks|" +
    "lightning|hurricanes|islanders|devils|blues|predators|ducks|sharks|coyotes|" +
    // MLB
    "yankees|red sox|dodgers|cubs|mets|astros|braves|phillies|padres|mariners|" +
    // Rugby
    "stade toulousain|section paloise|racing 92|saracens|harlequins|leinster|munster|crusaders" +
  ")\\b",
  "i",
);

export function nameLooksLikeOtherSport(name: string): boolean {
  return OTHER_SPORT_TEAMS.test(name);
}

function looksLikeMatchName(name: string): boolean {
  if (!VERSUS.test(name)) return false;
  const [home = "", away = ""] = name.split(VERSUS);
  if (home.trim().length < 3 || away.trim().length < 3) return false;
  // "SKY SPORTS PREMIER LEAGUE" has no separator, but guard anyway.
  return !NOT_A_MATCH.test(home.trim()) && !NOT_A_MATCH.test(away.trim());
}

/** Strips quality and provider decorations: "(FHD) : Getafe vs Sevilla". */
function cleanMatchName(name: string): string {
  return name
    .replace(/\((?:fhd|hd|uhd|sd|4k|1080p?|720p?)\)/gi, " ")
    .replace(/^\s*[a-z]{2,3}\s*:\s*/i, " ")
    .replace(/\s*:\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Catalog groups are English catch-alls; the agenda reads in Spanish. */
export function leagueLabel(group: string | undefined): string {
  const value = group?.trim();
  if (!value || GENERIC_GROUP.test(value) || /^(football|soccer|f[uú]tbol)$/i.test(value)) return "Fútbol";
  return value;
}

/**
 * Words every other club carries. Matching on them paired "Swansea City" with
 * "Birmingham City" and offered the wrong match's channel.
 */
const GENERIC_TEAM_WORDS = new Set([
  "fc", "cf", "sc", "ac", "afc", "cd", "ca", "club", "city", "united", "athletic", "atletico", "sporting",
  "real", "rovers", "wanderers", "town", "county", "state", "deportivo", "de", "del", "la", "el", "los",
  "las", "and", "the", "fk", "sk", "sv", "vfb", "vfl", "us", "as", "ss", "rc", "rcd", "racing",
  "juniors", "central", "union", "san", "santa", "saint", "st", "plate", "esporte", "clube", "albion",
  "hotspur", "olympique", "inter", "internacional", "dynamo", "dinamo", "red", "bull",
]);

type Opponents = Pick<Fixture, "home" | "away">;

/**
 * Spanish names the agenda uses for European clubs, mapped to the names the
 * channel lists carry. Without them "Como vs Bolonia" showed no signal while
 * "Como vs Bologna" was on air.
 */
const TEAM_ALIASES: Record<string, string> = {
  brujas: "brugge", bolonia: "bologna", napoles: "napoli", genova: "genoa", venecia: "venezia",
  florencia: "fiorentina", turin: "torino", marsella: "marseille", niza: "nice", burdeos: "bordeaux",
  estrasburgo: "strasbourg", munich: "munchen", hamburgo: "hamburg", colonia: "koln",
  friburgo: "freiburg", maguncia: "mainz", francfort: "frankfurt", wolfsburgo: "wolfsburg",
  augsburgo: "augsburg", gante: "gent", amberes: "antwerp", oporto: "porto", lisboa: "lisbon",
  "estrella roja": "crvena zvezda", copenhague: "copenhagen", praga: "praha",
};
const ALIAS_PATTERN = new RegExp(`\\b(${Object.keys(TEAM_ALIASES).join("|")})\\b`, "g");

function prepareTeam(team: string) {
  const name = normalizeChannelName(team);
  return {
    name,
    local: name.replace(ALIAS_PATTERN, (word) => TEAM_ALIASES[word] ?? word),
    words: name.split(" ").filter((token) => token.length >= 4 && !GENERIC_TEAM_WORDS.has(token)),
  };
}

type Team = ReturnType<typeof prepareTeam>;
type Pair = { home: Team; away: Team };

function preparePair({ home, away }: Opponents): Pair {
  return { home: prepareTeam(home), away: prepareTeam(away) };
}

function sameOpponents(a: Pair, b: Pair): boolean {
  return (teamsMatch(a.home, b.home) && teamsMatch(a.away, b.away)) ||
    (teamsMatch(a.home, b.away) && teamsMatch(a.away, b.home));
}

/** Loose same-club check: "River Plate" ~ "CA River Plate", "Feyenoord" ~ "Feyenoord Rotterdam". */
export function sameTeam(a: string, b: string): boolean {
  return teamsMatch(prepareTeam(a), prepareTeam(b));
}

function teamsMatch(a: Team, b: Team): boolean {
  const left = a.local;
  const right = b.local;
  if (!left || !right) return false;
  if (left === right || ` ${left} `.includes(` ${right} `) || ` ${right} `.includes(` ${left} `)) return true;
  return b.words.some((token) => a.words.includes(token));
}

/** "Arsenal vs Bournemouth · RoxieStreams" → its two sides, or null. */
export function opponentsFromName(name: string): Opponents | null {
  const base = cleanMatchName(name.split(/\s+[·|]\s+/)[0] ?? name);
  if (!looksLikeMatchName(base)) return null;
  const [home = "", away = ""] = base.split(VERSUS);
  return { home: home.trim(), away: away.trim() };
}

/**
 * Two channel names for the same match, across providers that spell the
 * clubs differently ("Brighton & Hove Albion vs Everton" ~ "Brighton vs Everton").
 */
export function sameMatchName(a: string, b: string): boolean {
  const left = opponentsFromName(a);
  const right = opponentsFromName(b);
  return Boolean(left && right && sameOpponents(preparePair(left), preparePair(right)));
}

/**
 * Builds agenda entries from live channels that name a specific match. These
 * carry no kickoff time from the provider, so they are treated as in progress:
 * a live catalog only lists a match while it is on.
 */
export function fixturesFromChannels(channels: Channel[], now = Date.now()): Fixture[] {
  const out: Fixture[] = [];
  const seen = new Set<string>();
  // Catalogs list the same event twice: once in a catch-all group ("Today",
  // "Live Now") and once under its sport ("Basketball"). The sport-specific
  // listing tells what a catch-all entry really is, so college basketball no
  // longer shows up in a football agenda just because it sat under "Today".
  const specificGroup = new Map<string, string>();
  for (const channel of channels) {
    if (channel.group && !GENERIC_GROUP.test(channel.group.trim())) {
      specificGroup.set(normalizeChannelName(cleanMatchName(channel.name ?? "")), channel.group);
    }
  }
  for (const channel of channels) {
    const name = cleanMatchName(channel.name ?? "");
    if (!looksLikeMatchName(name)) continue;
    const group = specificGroup.get(normalizeChannelName(name)) ?? channel.group;
    if (groupIsOtherSport(group)) continue;
    // A football-named group is enough on its own; a mixed catalog has to get
    // past the other-sport check on the match name.
    if (!groupIsFootball(group) && nameLooksLikeOtherSport(name)) continue;
    const [rawHome = "", rawAway = ""] = name.split(VERSUS);
    const home = rawHome.trim();
    const away = rawAway.trim();
    const key = `${normalizeChannelName(home)}|${normalizeChannelName(away)}`;
    if (!key.replace("|", "") || seen.has(key)) continue;
    seen.add(key);
    out.push({
      id: `channel:${key}`,
      title: `${home} vs ${away}`,
      home,
      away,
      league: leagueLabel(group),
      kickoff: now,
      status: "live",
      rawStatus: "live",
      source: "channel",
    });
  }
  return out;
}

/* ---------------------------- Public API ---------------------------- */

/** A scheduled entry beats a channel-derived one: it knows the real kickoff. */
const SOURCE_RANK: Record<Fixture["source"], number> = { espn: 0, thesportsdb: 1, ics: 2, channel: 3 };

function dedupe(fixtures: Fixture[]): Fixture[] {
  const seen = new Map<string, { fixture: Fixture; pair: Pair }>();
  // Team names alone, so the same match arriving from a calendar and from a
  // live channel collapses into one entry even though only one of them knows
  // the kickoff time.
  for (const fixture of [...fixtures].sort(
    (a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source] || a.kickoff - b.kickoff,
  )) {
    const pair = preparePair(fixture);
    const key = `${pair.home.name}|${pair.away.name}`;
    // Feeds spell clubs differently ("Feyenoord" / "Feyenoord Rotterdam"), so
    // an exact key misses; fall back to the same two clubs within a day.
    const existing =
      seen.get(key) ??
      [...seen.values()].find(
        (other) =>
          Math.abs(other.fixture.kickoff - fixture.kickoff) <= DAY_MS &&
          sameOpponents(other.pair, pair),
      );
    if (!existing) {
      seen.set(key, { fixture, pair });
      continue;
    }
    // Same teams more than a day apart is a different leg, not a duplicate.
    if (Math.abs(existing.fixture.kickoff - fixture.kickoff) > DAY_MS) {
      seen.set(`${key}|${Math.round(fixture.kickoff / DAY_MS)}`, { fixture, pair });
    }
  }
  return Array.from(seen.values(), (entry) => entry.fixture).sort((a, b) => a.kickoff - b.kickoff);
}

export async function getFixtures(
  options: { daysBack?: number; daysForward?: number; channels?: Channel[] } = {},
): Promise<Fixture[]> {
  const timeZone = env.timezone;
  const daysBack = options.daysBack ?? 0;
  const daysForward = options.daysForward ?? 1;
  const dates = new Set<string>();
  const now = Date.now();
  for (let offset = -daysBack; offset <= daysForward; offset++) {
    dates.add(dateKeyInTz(new Date(now + offset * DAY_MS), timeZone));
  }
  const [espn, tsdb, ics] = await Promise.all([
    Promise.all([...dates].map((date) => fetchEspnDay(date))),
    Promise.all([...dates].map((date) => fetchTsdbDay(date))),
    fetchIcsFixtures(),
  ]);
  const fromChannels = options.channels ? fixturesFromChannels(options.channels, now) : [];
  return dedupe([...espn.flat(), ...tsdb.flat(), ...ics, ...fromChannels]);
}

/**
 * Folds playable matches into an already-fetched agenda. Lets a page load the
 * schedule and the channel index in parallel and still end up with a single
 * list, instead of showing "no hay partidos" beside a column of live ones.
 */
export function mergeChannelFixtures(fixtures: Fixture[], channels: Channel[], now = Date.now()): Fixture[] {
  if (channels.length === 0) return fixtures;
  return dedupe([...fixtures, ...fixturesFromChannels(channels, now)]);
}

export function todaysFixtures(fixtures: Fixture[], now = Date.now()): Fixture[] {
  const timeZone = env.timezone;
  const today = dateKeyInTz(new Date(now), timeZone);
  return fixtures.filter((fixture) => dateKeyInTz(new Date(fixture.kickoff), timeZone) === today);
}

export function liveFixtures(fixtures: Fixture[], now = Date.now()): Fixture[] {
  return fixtures
    .filter((fixture) => statusFor(fixture.kickoff, fixture.rawStatus, now, fixture.league) === "live")
    .sort((a, b) => a.kickoff - b.kickoff);
}

/** Re-derives the status against the current clock, keeping upstream's word. */
export function currentStatus(fixture: Fixture, now = Date.now()): FixtureStatus {
  return statusFor(fixture.kickoff, fixture.rawStatus, now, fixture.league);
}

export function upcomingFixtures(fixtures: Fixture[], now = Date.now()): Fixture[] {
  return fixtures.filter((fixture) => fixture.kickoff > now).sort((a, b) => a.kickoff - b.kickoff);
}

export interface FixtureMatch {
  fixture: Fixture;
  channels: Channel[];
  score: number;
  /** True when the broadcaster was guessed because the feed had no TV data. */
  inferred: boolean;
}

// Argentine rights are split between these, and TheSportsDB often ships no TV
// station for a match. Ordered by how likely they are to carry a big match.
const AR_BROADCASTERS: Array<{ pattern: RegExp; rank: number }> = [
  { pattern: /espn premium/i, rank: 0 },
  { pattern: /tnt sports/i, rank: 1 },
  { pattern: /\bespn\b/i, rank: 2 },
  { pattern: /tyc sports/i, rank: 3 },
  { pattern: /fox sports/i, rank: 4 },
  { pattern: /deportv/i, rank: 5 },
  { pattern: /telefe|el trece|eltrece|tv p[uú]blica/i, rank: 6 },
];

function inferredBroadcasters(fixture: Fixture, channels: Channel[]): Channel[] {
  if (!ARGENTINE.test(fixture.league) && !CUPS.test(fixture.league)) return [];
  const ranked = channels
    .filter((channel) => /argentin/i.test(`${channel.group ?? ""} ${channel.name ?? ""}`))
    .filter((channel) => !VERSUS.test(channel.name))
    .map((channel) => {
      const name = normalizeChannelName(channel.name);
      const hit = AR_BROADCASTERS.find((candidate) => candidate.pattern.test(name));
      return hit ? { channel, rank: hit.rank } : null;
    })
    .filter((entry): entry is { channel: Channel; rank: number } => entry !== null)
    .sort((a, b) => a.rank - b.rank);
  return ranked.slice(0, 3).map((entry) => entry.channel);
}

function prepareChannel(channel: Channel) {
  const name = normalizeChannelName(channel.name);
  const bonus = spanishBonus(channel);
  const event = cleanMatchName(channel.name);
  if (/\s(?:vs?\.?|x)\s/i.test(event) || looksLikeMatchName(event)) {
    const [home = "", away = ""] = event.split(VERSUS);
    return { channel, name, bonus, pair: preparePair({ home, away }) };
  }
  return { channel, name, bonus, words: name.split(" ") };
}

/** Prepare a catalog once per agenda. A refreshed index gets a new matcher. */
export function createFixtureMatcher(channels: Channel[]) {
  const prepared = channels.map(prepareChannel);
  return (fixture: Fixture) => matchPrepared(fixture, channels, prepared);
}

export function matchFixtureChannels(fixture: Fixture, channels: Channel[]): FixtureMatch {
  return createFixtureMatcher(channels)(fixture);
}

function matchPrepared(fixture: Fixture, channels: Channel[], prepared: ReturnType<typeof prepareChannel>[]): FixtureMatch {
  const teams = preparePair(fixture);
  const stationTokens = (fixture.tv ?? [])
    .map((station) => normalizeChannelName(station))
    .filter(Boolean)
    .map((station) => ({
      station,
      tokens: station.split(" ").filter((token) => token.length >= 3 && !/^(sports?|deportes|futbol|football|tv|live|hd)$/.test(token)),
    }));

  const scored = prepared.map((entry) => {
    const { name, pair, words } = entry;
    if (!name) return { entry, score: 0 };
    // An explicit event outranks a station. TV metadata must never rescue
    // another match that happens to share a club or broadcaster.
    if (pair) return { entry, score: sameOpponents(pair, teams) ? 90 : 0 };
    let score = 0;
    for (const { name: team, words: teamWords } of [teams.home, teams.away]) {
      if (team.length >= 3 && ` ${name} `.includes(` ${team} `)) score += 45;
      else if (teamWords.some((token) => words.includes(token))) score += 18;
    }
    // A channel can match several broadcast listings. Count only the strongest one.
    let stationScore = 0;
    for (const { station, tokens } of stationTokens) {
      if (name.includes(station) || station.includes(name)) {
        stationScore = 55;
        break;
      }
      if (tokens.some((token) => name.includes(token))) stationScore = 30;
    }
    return { entry, score: score + stationScore };
  });

  // La misma señal suele venir de dos fuentes con el mismo nombre ("ESPN HD"
  // importado de dos manifiestos). Para el que mira son el mismo botón, así
  // que se queda la mejor puntuada de cada nombre.
  const seenNames = new Set<string>();
  const channelsForFixture = scored
    .filter((entry) => entry.score > 0)
    // Spanish narration breaks ties and close calls in the order shown; it
    // never adds a channel or changes how sure the match is.
    .sort((a, b) => b.score + b.entry.bonus - (a.score + a.entry.bonus))
    .filter(({ entry: { name } }) => {
      if (seenNames.has(name)) return false;
      seenNames.add(name);
      return true;
    })
    .slice(0, 8)
    .map(({ entry }) => entry.channel);

  const best = scored.reduce((max, entry) => Math.max(max, entry.score), 0);
  if (best === 0) {
    const inferred = inferredBroadcasters(fixture, channels);
    return { fixture, channels: inferred, score: 0, inferred: inferred.length > 0 };
  }
  return { fixture, channels: channelsForFixture, score: best, inferred: false };
}

export function formatKickoff(kickoff: number, locale = "es-AR", timeZone = env.timezone): string {
  const label = new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(kickoff));
  return label.charAt(0).toLocaleUpperCase(locale) + label.slice(1);
}

/** Compact clock for lists that already sit inside a single day. */
export function formatKickoffTime(kickoff: number, locale = "es-AR", timeZone = env.timezone): string {
  return new Intl.DateTimeFormat(locale, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(kickoff));
}

export { dateKeyInTz, statusFor, parseIcs, parseIcsDate };

function spanishBonus(channel: Channel): number {
  return detectLanguage(channel.name, channel.group, channel.sourceName) === "es" ? 10 : 0;
}
