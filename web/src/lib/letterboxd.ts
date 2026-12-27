import { cacheGet, cacheSet } from "./cache";
import { fetchJson, fetchText } from "./http";
import { logger } from "./logger";
import { getSetting, setSetting } from "./state/settings";
import type { AddonMetaPreview } from "./addons";

/**
 * Letterboxd has no public API (it is granted case by case), so Fubol reads
 * the two things a profile publishes: the diary RSS feed and the public
 * watchlist pages. Read-only: Fubol cannot log a film back to Letterboxd.
 *
 * The username lives in settings (admin panel) or FUBOL_LETTERBOXD_USER, never
 * in the code: the repository is public.
 */

export const LETTERBOXD_USER_KEY = "letterboxd.user";
const IDS_KEY = "letterboxd.ids";

const USER_PATTERN = /^[A-Za-z0-9_]{2,40}$/;
const UA = "Mozilla/5.0 (compatible; Fubol/1.0; personal library sync)";

export interface LetterboxdFilm {
  title: string;
  year?: number;
  slug: string;
}

export interface DiaryEntry extends LetterboxdFilm {
  watchedDate?: string;
  /** 0.5–5 stars, when the entry has one. */
  rating?: number;
  rewatch: boolean;
  liked: boolean;
  tmdbId?: string;
}

export async function letterboxdUser(): Promise<string | undefined> {
  const stored = (await getSetting(LETTERBOXD_USER_KEY))?.trim();
  const value = stored || process.env.FUBOL_LETTERBOXD_USER?.trim();
  return value && USER_PATTERN.test(value) ? value.toLowerCase() : undefined;
}

export function normalizeLetterboxdUser(input: string): string | null {
  const trimmed = input.trim();
  const fromUrl = trimmed.match(/letterboxd\.com\/([A-Za-z0-9_]+)/i)?.[1];
  const candidate = fromUrl ?? trimmed.replace(/^@/, "");
  return USER_PATTERN.test(candidate) ? candidate.toLowerCase() : null;
}

/* ------------------------------ Parsing ------------------------------ */

function decodeEntities(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#039;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(block: string, name: string): string | undefined {
  const match = block.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`));
  return match?.[1] !== undefined ? decodeEntities(match[1]) : undefined;
}

/** Diary entries from the profile RSS. Lists and reviews without a film are skipped. */
export function parseDiaryRss(xml: string): DiaryEntry[] {
  const out: DiaryEntry[] = [];
  for (const [, block = ""] of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const title = tag(block, "letterboxd:filmTitle");
    const link = tag(block, "link") ?? "";
    const slug = link.match(/\/film\/([^/]+)\/?/)?.[1];
    if (!title || !slug) continue;
    const year = Number(tag(block, "letterboxd:filmYear"));
    const rating = Number(tag(block, "letterboxd:memberRating"));
    out.push({
      title,
      year: Number.isFinite(year) && year > 0 ? year : undefined,
      slug,
      watchedDate: tag(block, "letterboxd:watchedDate"),
      rating: Number.isFinite(rating) && rating > 0 ? rating : undefined,
      rewatch: tag(block, "letterboxd:rewatch") === "Yes",
      liked: tag(block, "letterboxd:memberLike") === "Yes",
      tmdbId: tag(block, "tmdb:movieId"),
    });
  }
  return out;
}

/** "Children of Men (2006)" → title and year. */
export function splitNameYear(name: string): { title: string; year?: number } {
  const match = name.match(/^(.*)\s\((\d{4})\)$/);
  return match ? { title: match[1]!.trim(), year: Number(match[2]) } : { title: name.trim() };
}

export function parseWatchlistPage(html: string): { films: LetterboxdFilm[]; lastPage: number } {
  const films: LetterboxdFilm[] = [];
  const seen = new Set<string>();
  for (const [element = ""] of html.matchAll(/<div[^>]*data-item-slug="[^"]*"[^>]*>/g)) {
    const slug = element.match(/data-item-slug="([^"]+)"/)?.[1];
    const name = element.match(/data-item-name="([^"]+)"/)?.[1];
    if (!slug || !name || seen.has(slug)) continue;
    seen.add(slug);
    films.push({ ...splitNameYear(decodeEntities(name)), slug });
  }
  const pages = [...html.matchAll(/\/watchlist\/page\/(\d+)\//g)].map((match) => Number(match[1]));
  return { films, lastPage: Math.max(1, ...pages) };
}

/* ------------------------------ Fetching ------------------------------ */

const DIARY_TTL = 30 * 60_000;
const WATCHLIST_TTL = 6 * 3600_000;
const MAX_WATCHLIST_PAGES = 20;

const inflight = new Map<string, Promise<unknown>>();

/**
 * Letterboxd answers slowly and does not like bursts, and on Vercel every
 * instance has its own memory. So each list is kept in the shared state with
 * the time it was read: pages use the saved copy while it is fresh, refresh it
 * once when it is not, and fall back to it when Letterboxd does not answer.
 */
async function persisted<T>(key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const memo = cacheGet<T>(key);
  if (memo !== undefined) return memo;
  let saved: { at: number; value: T } | undefined;
  try {
    const raw = await getSetting(key);
    saved = raw ? (JSON.parse(raw) as { at: number; value: T }) : undefined;
  } catch {
    saved = undefined;
  }
  if (saved && Date.now() - saved.at < ttl) {
    cacheSet(key, saved.value, Math.min(ttl, 5 * 60_000));
    return saved.value;
  }
  const running = inflight.get(key) as Promise<T> | undefined;
  if (running) return running;
  const task = (async () => {
    try {
      const value = await load();
      await setSetting(key, JSON.stringify({ at: Date.now(), value }));
      cacheSet(key, value, Math.min(ttl, 5 * 60_000));
      return value;
    } catch (error) {
      logger.warn("letterboxd_failed", { key, saved: Boolean(saved), error });
      if (saved) {
        // Retry in a few minutes, not on every page view.
        cacheSet(key, saved.value, 5 * 60_000);
        return saved.value;
      }
      throw error;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, task);
  return task;
}

export async function fetchDiary(user: string): Promise<DiaryEntry[]> {
  return persisted(`letterboxd.diary.${user}`, DIARY_TTL, async () => {
    const { text } = await fetchText(`https://letterboxd.com/${user}/rss/`, {
      timeoutMs: 45_000,
      maxBytes: 2_000_000,
      headers: { "user-agent": UA },
    });
    return parseDiaryRss(text);
  });
}

export async function fetchWatchlist(user: string): Promise<LetterboxdFilm[]> {
  return persisted(`letterboxd.watchlist.${user}`, WATCHLIST_TTL, async () => {
    const page = async (n: number) =>
      parseWatchlistPage(
        (
          await fetchText(`https://letterboxd.com/${user}/watchlist/${n > 1 ? `page/${n}/` : ""}`, {
            timeoutMs: 60_000,
            maxBytes: 3_000_000,
            headers: { "user-agent": UA },
          })
        ).text,
      );
    const first = await page(1);
    const films = [...first.films];
    // One page at a time with a pause: after a burst Letterboxd answers its
    // HTML pages in 30–60 s (the RSS stays fast), and it is someone else's server.
    const last = Math.min(first.lastPage, MAX_WATCHLIST_PAGES);
    for (let n = 2; n <= last; n++) {
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const result = await page(n).catch(() => null);
      if (!result) break;
      films.push(...result.films);
    }
    return films;
  });
}

/* --------------------------- Catalog matching --------------------------- */

export function normalizeTitle(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Best Cinemeta match for a Letterboxd film: same title, release year within one. */
export function pickMatch(film: LetterboxdFilm, metas: AddonMetaPreview[]): AddonMetaPreview | undefined {
  const wanted = normalizeTitle(film.title);
  const yearOf = (meta: AddonMetaPreview) => Number(String(meta.releaseInfo ?? "").slice(0, 4)) || undefined;
  const yearOk = (meta: AddonMetaPreview) => {
    const year = yearOf(meta);
    return !film.year || !year || Math.abs(year - film.year) <= 1;
  };
  const candidates = metas.filter((meta) => /^tt\d+$/.test(meta.id) && yearOk(meta));
  return (
    candidates.find((meta) => normalizeTitle(meta.name ?? "") === wanted && yearOf(meta) === film.year) ??
    candidates.find((meta) => normalizeTitle(meta.name ?? "") === wanted) ??
    (film.year ? candidates.find((meta) => yearOf(meta) === film.year && normalizeTitle(meta.name ?? "").startsWith(wanted)) : undefined)
  );
}

type IdMap = Record<string, { id: string; name: string; poster?: string; year?: string } | null>;

async function loadIds(): Promise<IdMap> {
  try {
    return JSON.parse((await getSetting(IDS_KEY)) ?? "{}") as IdMap;
  } catch {
    return {};
  }
}

async function searchCinemeta(film: LetterboxdFilm): Promise<AddonMetaPreview | undefined> {
  const url = `https://v3-cinemeta.strem.io/catalog/movie/top/search=${encodeURIComponent(film.title)}.json`;
  const { data } = await fetchJson<{ metas?: AddonMetaPreview[] }>(url, { timeoutMs: 8_000 });
  return pickMatch(film, data.metas ?? []);
}

/**
 * Letterboxd films as catalog entries (IMDb ids, which every addon speaks).
 * Matches are remembered in settings so each film is looked up once, ever;
 * a film with no match is remembered too and not searched again.
 */
export async function toMetas(films: LetterboxdFilm[], budget = 60): Promise<AddonMetaPreview[]> {
  return (await resolveFilms(films, budget)).metas;
}

async function resolveFilms(
  films: LetterboxdFilm[],
  budget: number,
): Promise<{ metas: AddonMetaPreview[]; pending: number; unmatched: number }> {
  const ids = await loadIds();
  const missing = films.filter((film) => !(film.slug in ids)).slice(0, budget);
  if (missing.length > 0) {
    for (let i = 0; i < missing.length; i += 6) {
      await Promise.all(
        missing.slice(i, i + 6).map(async (film) => {
          try {
            const meta = await searchCinemeta(film);
            ids[film.slug] = meta
              ? { id: meta.id, name: meta.name ?? film.title, poster: meta.poster, year: meta.releaseInfo }
              : null;
          } catch {
            // Network trouble is not "no match": leave it for next time.
          }
        }),
      );
    }
    await setSetting(IDS_KEY, JSON.stringify(ids));
  }
  const seen = new Set<string>();
  const metas = films.flatMap((film) => {
    const hit = ids[film.slug];
    if (!hit || seen.has(hit.id)) return [];
    seen.add(hit.id);
    return [{ id: hit.id, type: "movie", name: hit.name, poster: hit.poster, releaseInfo: hit.year } as AddonMetaPreview];
  });
  return {
    metas,
    pending: films.filter((film) => !(film.slug in ids)).length,
    unmatched: films.filter((film) => ids[film.slug] === null).length,
  };
}

export interface LetterboxdLibrary {
  user: string;
  watchlist: AddonMetaPreview[];
  watchlistTotal: number;
  /** Not looked up yet: they fill in on later visits. */
  watchlistPending: number;
  /** Looked up and not found in the catalog (shorts, TV specials, very new films). */
  watchlistUnmatched: number;
  diary: AddonMetaPreview[];
  /** IMDb ids the person has logged as watched. */
  watched: string[];
}

export async function getLetterboxdLibrary(): Promise<LetterboxdLibrary | null> {
  const user = await letterboxdUser();
  if (!user) return null;
  const [diaryResult, watchlistResult] = await Promise.allSettled([fetchDiary(user), fetchWatchlist(user)]);
  const diaryFilms = diaryResult.status === "fulfilled" ? diaryResult.value : [];
  const watchlistFilms = watchlistResult.status === "fulfilled" ? watchlistResult.value : [];
  const diary = await toMetas(diaryFilms, 30);
  // The watchlist is resolved a batch per visit, so the first load stays quick
  // and the rest fills in over the next few.
  const watchlist = await resolveFilms(watchlistFilms, 60);
  return {
    user,
    watchlist: watchlist.metas,
    watchlistTotal: watchlistFilms.length,
    watchlistPending: watchlist.pending,
    watchlistUnmatched: watchlist.unmatched,
    diary,
    watched: diary.map((meta) => meta.id),
  };
}
