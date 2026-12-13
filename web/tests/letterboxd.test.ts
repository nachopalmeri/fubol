import { describe, expect, it } from "vitest";
import {
  normalizeLetterboxdUser,
  parseDiaryRss,
  parseWatchlistPage,
  pickMatch,
  splitNameYear,
} from "../src/lib/letterboxd";
import type { AddonMetaPreview } from "../src/lib/addons";

const RSS = `<?xml version='1.0' encoding='utf-8'?><rss><channel>
<item><title>Dune, 2021</title><link>https://letterboxd.com/someone/film/dune-2021/</link>
<letterboxd:watchedDate>2026-11-17</letterboxd:watchedDate><letterboxd:rewatch>No</letterboxd:rewatch>
<letterboxd:filmTitle>Dune</letterboxd:filmTitle><letterboxd:filmYear>2021</letterboxd:filmYear>
<letterboxd:memberRating>4.5</letterboxd:memberRating><tmdb:movieId>438631</tmdb:movieId></item>
<item><title>Amélie &amp; co, 2001</title><link>https://letterboxd.com/someone/film/amelie/1/</link>
<letterboxd:filmTitle>Am&#233;lie &amp; co</letterboxd:filmTitle><letterboxd:filmYear>2001</letterboxd:filmYear>
<letterboxd:rewatch>Yes</letterboxd:rewatch></item>
<item><title>A list</title><link>https://letterboxd.com/someone/list/favs/</link></item>
</channel></rss>`;

const WATCHLIST = `<ul><li class="griditem"><div class="react-component" data-component-class="LazyPoster"
 data-item-name="Children of Men (2006)" data-item-slug="children-of-men" data-item-link="/film/children-of-men/"></div></li>
<li><div class="react-component" data-item-name="Argentina, 1985 (2022)" data-item-slug="argentina-1985"></div></li>
<li><div class="react-component" data-item-name="Children of Men (2006)" data-item-slug="children-of-men"></div></li></ul>
<a href="/someone/watchlist/page/2/">2</a><a href="/someone/watchlist/page/11/">11</a>`;

function meta(id: string, name: string, releaseInfo?: string): AddonMetaPreview {
  return { id, type: "movie", name, releaseInfo };
}

describe("Letterboxd diary RSS", () => {
  it("reads film, year, date, rating and TMDB id, and skips lists", () => {
    const entries = parseDiaryRss(RSS);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      title: "Dune",
      year: 2021,
      slug: "dune-2021",
      watchedDate: "2026-11-17",
      rating: 4.5,
      rewatch: false,
      tmdbId: "438631",
    });
    expect(entries[1]).toMatchObject({ title: "Amélie & co", slug: "amelie", rewatch: true, rating: undefined });
  });
});

describe("Letterboxd watchlist page", () => {
  it("reads every film once and the last page number", () => {
    const { films, lastPage } = parseWatchlistPage(WATCHLIST);
    expect(films).toEqual([
      { title: "Children of Men", year: 2006, slug: "children-of-men" },
      { title: "Argentina, 1985", year: 2022, slug: "argentina-1985" },
    ]);
    expect(lastPage).toBe(11);
  });

  it("splits a name without a year", () => {
    expect(splitNameYear("Untitled Project")).toEqual({ title: "Untitled Project" });
  });
});

describe("matching a film to the catalog", () => {
  it("prefers same title and year over a remake", () => {
    const hit = pickMatch({ title: "Dune", year: 2021, slug: "dune-2021" }, [
      meta("tt0087182", "Dune", "1984"),
      meta("tt1160419", "Dune", "2021"),
    ]);
    expect(hit?.id).toBe("tt1160419");
  });

  it("tolerates punctuation and a one-year release gap", () => {
    const hit = pickMatch({ title: "Argentina, 1985", year: 2022, slug: "argentina-1985" }, [
      meta("tt15301048", "Argentina 1985", "2023"),
    ]);
    expect(hit?.id).toBe("tt15301048");
  });

  it("returns nothing rather than a wrong film", () => {
    expect(pickMatch({ title: "Children of Men", year: 2006, slug: "c" }, [meta("tt1", "Men", "2022")])).toBeUndefined();
  });
});

describe("Letterboxd username", () => {
  it("accepts a profile URL or a bare name", () => {
    expect(normalizeLetterboxdUser("https://letterboxd.com/SomeOne/")).toBe("someone");
    expect(normalizeLetterboxdUser("@some_one")).toBe("some_one");
    expect(normalizeLetterboxdUser("bad name!")).toBeNull();
  });
});
