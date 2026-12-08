import type { Metadata } from "next";
import BrowseView from "@/components/BrowseView";
import { requirePageSession } from "@/lib/auth";
import { withTimeout } from "@/lib/http";
import { browseVod, type BrowseResult } from "@/lib/vod/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Películas",
  description: "Películas por género, populares o mejor puntuadas.",
};

const EMPTY: BrowseResult = { metas: [], genres: [], filterable: false };

export default async function MoviesPage({
  searchParams,
}: {
  searchParams: Promise<{ genero?: string; orden?: string }>;
}) {
  const session = await requirePageSession("vod");
  const { genero, orden } = await searchParams;
  const sort = orden === "mejores" ? "best" : "popular";
  const result = await withTimeout(browseVod("movie", { genre: genero, sort }), 28000, "catálogo").catch(() => EMPTY);
  return (
    <BrowseView
      title="Películas"
      basePath="/peliculas"
      result={result}
      genre={genero && result.genres.includes(genero) ? genero : undefined}
      sort={sort}
      isAdmin={session.role === "admin"}
    />
  );
}
