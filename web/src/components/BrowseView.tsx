import Link from "next/link";
import { PosterCard } from "@/components/PosterRow";
import { IconSettings } from "@/components/icons";
import { genreEs } from "@/lib/vod/genres";
import type { BrowseResult, BrowseSort } from "@/lib/vod/service";

/**
 * Películas and Series share one browse screen: genre chips, a popular / best
 * rated switch, and a poster grid. Filters are plain links, so they work with
 * a TV remote, without JavaScript, and survive a reload or a shared URL.
 */
export default function BrowseView({
  title,
  basePath,
  result,
  genre,
  sort,
  isAdmin,
  list,
  watchlistLabel,
  watched = [],
  note,
}: {
  title: string;
  basePath: string;
  result: BrowseResult;
  genre?: string;
  sort: BrowseSort;
  isAdmin: boolean;
  /** "watchlist" when showing the Letterboxd watchlist instead of a catalog. */
  list?: "watchlist";
  /** Chip label for the watchlist; no chip when Letterboxd is not linked. */
  watchlistLabel?: string;
  /** IMDb ids logged as watched on Letterboxd. */
  watched?: string[];
  note?: string;
}) {
  const seen = new Set(watched);
  const href = (next: { genre?: string; sort?: BrowseSort; list?: "watchlist" }) => {
    const params = new URLSearchParams();
    if (next.list) params.set("lista", next.list);
    if (next.genre) params.set("genero", next.genre);
    if (next.sort && next.sort !== "popular") params.set("orden", "mejores");
    const query = params.toString();
    return query ? `${basePath}?${query}` : basePath;
  };
  const noun = title.toLowerCase();

  return (
    <main className="browse">
      <header className="browse-head">
        <h1>{title}</h1>
      </header>

      {result.filterable && (
        <div className="browse-bar">
          <nav className="browse-chips" aria-label="Género">
            <Link href={href({ sort })} aria-current={!genre && !list ? "page" : undefined} scroll={false}>
              Todas
            </Link>
            {watchlistLabel && (
              <Link href={href({ list: "watchlist" })} aria-current={list ? "page" : undefined} scroll={false}>
                {watchlistLabel}
              </Link>
            )}
            {result.genres.map((option) => (
              <Link
                key={option}
                href={href({ genre: option, sort })}
                aria-current={genre === option ? "page" : undefined}
                scroll={false}
              >
                {genreEs(option)}
              </Link>
            ))}
          </nav>
          {!list && <nav className="browse-sort" aria-label="Orden">
            <Link href={href({ genre, sort: "popular" })} aria-current={sort === "popular" ? "page" : undefined} scroll={false}>
              Populares
            </Link>
            <Link href={href({ genre, sort: "best" })} aria-current={sort === "best" ? "page" : undefined} scroll={false}>
              Mejor puntuadas
            </Link>
          </nav>}
        </div>
      )}

      {note && result.metas.length > 0 && <p className="browse-note">{note}</p>}

      {result.metas.length === 0 ? (
        <div className="empty-state browse-empty">
          <h2>{genre ? `No hay ${noun} de ${genreEs(genre).toLowerCase()} para ver ahora` : `No hay ${noun} disponibles ahora`}</h2>
          <p>
            {isAdmin
              ? "Solo se muestran títulos con una fuente que el navegador puede abrir o un torrent que el resolver puede servir. Revisá los proveedores en el panel."
              : "Probá con otro género o volvé más tarde."}
          </p>
          <div className="page-actions">
            {genre && (
              <Link href={href({ sort })} className="btn btn-primary btn-sm">
                Ver todas
              </Link>
            )}
            {isAdmin && (
              <Link href="/admin" className="btn btn-ghost btn-sm">
                <IconSettings size={15} /> Abrir panel
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className="browse-grid">
          {result.metas.map((meta) => (
            <PosterCard key={meta.id} meta={meta} watched={seen.has(meta.id)} />
          ))}
        </div>
      )}
    </main>
  );
}
