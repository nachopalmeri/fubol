import type { Metadata } from "next";
import BrowseView from "@/components/BrowseView";
import { requirePageSession } from "@/lib/auth";
import { withTimeout } from "@/lib/http";
import { browseVod, type BrowseResult } from "@/lib/vod/service";
import { getLetterboxdLibrary, type LetterboxdLibrary } from "@/lib/letterboxd";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Películas",
  description: "Películas por género, populares o mejor puntuadas.",
};

const EMPTY: BrowseResult = { metas: [], genres: [], filterable: false };

export default async function MoviesPage({
  searchParams,
}: {
  searchParams: Promise<{ genero?: string; orden?: string; lista?: string }>;
}) {
  const session = await requirePageSession("vod");
  const { genero, orden, lista } = await searchParams;
  const sort = orden === "mejores" ? "best" : "popular";
  const list = lista === "watchlist" ? "watchlist" : undefined;
  const [catalog, library] = await Promise.all([
    withTimeout(browseVod("movie", { genre: list ? undefined : genero, sort }), 28000, "catálogo").catch(() => EMPTY),
    withTimeout(getLetterboxdLibrary(), 8000, "letterboxd").catch((): LetterboxdLibrary | null => null),
  ]);
  const result: BrowseResult = list && library ? { ...catalog, metas: library.watchlist } : catalog;
  return (
    <BrowseView
      title="Películas"
      basePath="/peliculas"
      result={result}
      genre={!list && genero && result.genres.includes(genero) ? genero : undefined}
      list={list && library ? list : undefined}
      watchlistLabel={library ? "Mi watchlist" : undefined}
      watched={library?.watched}
      note={
        list && library
          ? `Tu watchlist de Letterboxd (@${library.user}): ${library.watchlist.length} de ${library.watchlistTotal} películas.${
              library.watchlistPending > 0 ? ` Faltan ${library.watchlistPending}, que se suman en las próximas visitas.` : ""
            }${library.watchlistUnmatched > 0 ? ` ${library.watchlistUnmatched} no están en el catálogo.` : ""}`
          : undefined
      }
      sort={sort}
      isAdmin={session.role === "admin"}
    />
  );
}
