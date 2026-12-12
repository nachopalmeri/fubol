import { Suspense } from "react";
import Link from "next/link";
import AmbientBackdrop from "@/components/AmbientBackdrop";
import FixtureCard from "@/components/FixtureCard";
import HeroCarousel from "@/components/HeroCarousel";
import KickoffCountdown from "@/components/KickoffCountdown";
import PosterRow from "@/components/PosterRow";
import SearchShortcut from "@/components/SearchShortcut";
import { requirePageSession } from "@/lib/auth";
import {
  currentStatus,
  formatKickoffTime,
  getFixtures,
  liveFixtures,
  matchFixtureChannels,
  mergeChannelFixtures,
  todaysFixtures,
  type Fixture,
} from "@/lib/live/fixtures";
import { getAllChannels } from "@/lib/live/sources";
import { getHomeRows } from "@/lib/vod/service";
import { getLetterboxdLibrary } from "@/lib/letterboxd";
import { heroItemsFrom } from "@/lib/vod/hero";
import { listProgress } from "@/lib/state/progress";
import { withTimeout } from "@/lib/http";
import { IconArrowRight, IconFilm, IconPlay, IconSettings } from "@/components/icons";

export const dynamic = "force-dynamic";

type HomeRows = Awaited<ReturnType<typeof getHomeRows>>;
type Channels = Awaited<ReturnType<typeof getAllChannels>>;
interface Agenda {
  fixtures: Fixture[];
  channels: Channels;
  today: Fixture[];
  failed: boolean;
}
type Session = Awaited<ReturnType<typeof requirePageSession>>;

/**
 * The page answers as soon as the session is known. Each block below waits
 * only for its own data inside a Suspense boundary, so the first thing on
 * screen never depends on the slowest provider: the catalogue sweep of a cold
 * instance takes seconds, "seguir viendo" takes milliseconds.
 */
export default async function HomePage() {
  const session = await requirePageSession();
  const canVod = session.role === "admin" || session.permissions.includes("vod");
  const canLive = session.role === "admin" || session.permissions.includes("live");
  const scope = session.role === "admin" ? "admin" : session.code;

  // Started here, awaited by the sections. Every promise settles to a value:
  // a rejected one nobody is awaiting yet would be an unhandled rejection.
  const rows: Promise<HomeRows> = canVod
    ? withTimeout(getHomeRows(12), 20000, "catalog").catch(() => [])
    : Promise.resolve([]);
  const agenda: Promise<Agenda> = canLive ? loadAgenda() : Promise.resolve(EMPTY_AGENDA);

  // "Para ver hoy": the feature and the two personal lists share the first
  // screen, so resuming or jumping into a live match never needs a scroll.
  return (
    <>
      <SearchShortcut />
      <main className="shell home-shell">
        <section className="home-today" aria-labelledby="today-title">
          <h1 id="today-title">Para ver hoy</h1>
          <Suspense fallback={<div className="home-hero" aria-busy="true" />}>
            <Hero rows={rows} />
          </Suspense>
          <Suspense fallback={null}>
            <TodaySide scope={scope} agenda={agenda} canLive={canLive} />
          </Suspense>
        </section>

        {canVod && (
          <Suspense fallback={null}>
            <WatchlistRow />
          </Suspense>
        )}

        <Suspense fallback={<div className="rows-skeleton" aria-hidden="true" />}>
          <Catalogue rows={rows} session={session} canVod={canVod} />
        </Suspense>

        {canLive && (
          <Suspense fallback={<div className="rows-skeleton" aria-hidden="true" />}>
            <AgendaSection agenda={agenda} />
          </Suspense>
        )}
      </main>
    </>
  );
}

const EMPTY_AGENDA: Agenda = { fixtures: [], channels: [], today: [], failed: false };

async function loadAgenda(): Promise<Agenda> {
  const [fixturesResult, channelsResult] = await Promise.allSettled([
    withTimeout(getFixtures({ daysBack: 0, daysForward: 1 }), 12000, "fixtures"),
    withTimeout(getAllChannels(), 8000, "channels"),
  ]);
  const channels = channelsResult.status === "fulfilled" ? channelsResult.value : [];
  // A timeout is not an empty schedule. Keeping the two apart is the only way
  // the screen can say "se cayó el proveedor" instead of "no hay fútbol".
  const failed = fixturesResult.status === "rejected";
  const fixtures = mergeChannelFixtures(
    fixturesResult.status === "fulfilled" ? fixturesResult.value : [],
    channels,
  );
  const today = [...liveFixtures(fixtures), ...todaysFixtures(fixtures)]
    .filter((fixture, index, list) => list.findIndex((item) => item.id === fixture.id) === index)
    .slice(0, 5);
  return { fixtures, channels, today, failed };
}

function heroFrom(rows: HomeRows) {
  const metas = rows.flatMap((row) => row.metas);
  // El hero muestra lo que se puede abrir; el catálogo entero vive abajo.
  return heroItemsFrom(
    [...metas].sort((a, b) => Number(Boolean(b.playableId)) - Number(Boolean(a.playableId))),
    6,
  );
}

async function Hero({ rows }: { rows: Promise<HomeRows> }) {
  const items = heroFrom(await rows);
  if (items.length === 0) return null;
  return (
    <>
      <AmbientBackdrop initial={items[0]?.backdrop || items[0]?.poster} />
      <HeroCarousel items={items} />
    </>
  );
}

async function TodaySide({ scope, agenda, canLive }: { scope: string; agenda: Promise<Agenda>; canLive: boolean }) {
  // Where this viewer stopped, on any device. A title opened and abandoned at
  // second zero is not "continue watching"; neither is one already finished.
  const resume = (await listProgress(scope).catch(() => []))
    .filter((item) => item.position > 0)
    .filter((item) => item.duration <= 0 || item.position / item.duration < 0.97)
    .slice(0, 4);
  // A match is listed only when a configured channel carries it: the row is a
  // door into the player, not a schedule (the agenda lives further down).
  const { today, channels } = canLive ? await agenda : EMPTY_AGENDA;
  // Finished matches stay in the agenda as results; here they would read as
  // "empieza" for a match that is over. Live ones first.
  const live = today
    .filter((fixture) => ["live", "scheduled"].includes(currentStatus(fixture)))
    .sort((a, b) => Number(currentStatus(b) === "live") - Number(currentStatus(a) === "live") || a.kickoff - b.kickoff)
    .map((fixture) => matchFixtureChannels(fixture, channels))
    .filter((match) => match.channels.length > 0)
    .slice(0, 2);
  if (resume.length === 0 && live.length === 0) return null;

  return (
    <div className="today-side">
      {resume.length > 0 && (
        <section aria-labelledby="resume-title">
          <h2 id="resume-title">Seguir viendo</h2>
          <ul className="today-list">
            {resume.map((item) => {
              const href =
                item.type === "series"
                  ? `/watch/series/${encodeURIComponent(item.id)}${item.episode ? `?ep=${encodeURIComponent(item.episode)}` : ""}`
                  : `/movie/${encodeURIComponent(item.id)}`;
              const percent = item.duration > 0 ? Math.min(100, Math.round((item.position / item.duration) * 100)) : 0;
              const left = item.duration > 0 ? Math.max(1, Math.round((item.duration - item.position) / 60)) : 0;
              return (
                <li key={`${item.type}:${item.id}:${item.episode ?? ""}`}>
                  <Link href={href} className="today-item" data-backdrop={item.poster || undefined}>
                    <span className="today-thumb">
                      {item.poster ? <img src={item.poster} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}
                    </span>
                    <span className="today-copy">
                      <strong>{item.name}</strong>
                      <span>
                        {item.type === "series" ? "Serie" : "Película"}
                        {left > 0 ? ` · quedan ${left} min` : ` · ${Math.floor(item.position / 60)} min vistos`}
                      </span>
                      <span className="today-progress" aria-label={`${percent}% visto`}>
                        <i style={{ width: `${percent}%` }} />
                      </span>
                    </span>
                    <IconPlay size={18} />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {live.length > 0 && (
        <section aria-labelledby="live-title">
          <h2 id="live-title">En vivo ahora</h2>
          <ul className="today-list">
            {live.map((match) => {
              const channel = match.channels[0];
              if (!channel) return null;
              const playing = currentStatus(match.fixture) === "live";
              return (
                <li key={match.fixture.id}>
                  <Link href={`/watch/live/${channel.id}`} className="today-item">
                    <span className="today-thumb today-thumb-live">
                      {playing ? <span className="live-tag">EN VIVO</span> : <span className="today-time">{formatKickoffTime(match.fixture.kickoff)}</span>}
                    </span>
                    <span className="today-copy">
                      <strong>{match.fixture.home} vs {match.fixture.away}</strong>
                      <span>
                        {playing ? "Se está jugando" : <>Empieza <KickoffCountdown kickoff={match.fixture.kickoff} /></>}
                        {match.fixture.league ? ` · ${match.fixture.league}` : ""}
                        {match.inferred ? " · señal probable" : ""}
                      </span>
                    </span>
                    <IconPlay size={18} />
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link className="today-more" href="/live">Todos los canales <IconArrowRight size={14} /></Link>
        </section>
      )}
    </div>
  );
}

async function Catalogue({ rows, session, canVod }: { rows: Promise<HomeRows>; session: Session; canVod: boolean }) {
  const ready = await rows;
  const empty = heroFrom(ready).length === 0;
  return (
    <>
      {empty ? (
          <section className="home-empty" aria-labelledby="home-title">
            <div className="home-empty-copy">
              <h2 id="home-title">{canVod ? "Una biblioteca compartida, lista para explorar." : "Tu acceso familiar en vivo."}</h2>
              <p>{canVod ? "No hay títulos con una fuente de reproducción verificada ahora. Cuando se configure una fuente compatible, acá aparecerán películas y series disponibles." : "Este link tiene acceso a los canales y la agenda. La disponibilidad depende de las fuentes configuradas."}</p>
              <div className="home-feature-actions">
                {session.role === "admin" ? <Link className="btn btn-primary" href="/admin"><IconSettings size={16} /> Revisar configuración</Link> : null}
                {canVod ? <><Link className="btn btn-ghost" href="/buscar">Buscar títulos</Link><Link className="text-link" href="/aprender">Aprender inglés <IconArrowRight size={15} /></Link></> : <Link className="btn btn-primary" href="/live">Ver canales</Link>}
              </div>
            </div>
            <div className="home-empty-mark" aria-hidden="true"><IconFilm size={42} /></div>
          </section>
    
      ) : null}
      <VodSections rows={ready} />
    </>
  );
}

async function AgendaSection({ agenda }: { agenda: Promise<Agenda> }) {
  const { today, channels, failed: agendaFailed } = await agenda;
  return (
    <section className="section agenda-section" aria-labelledby="agenda-title">
      <div className="section-head">
        <div><h2 id="agenda-title">Fútbol próximo</h2><p>Partidos programados. Si el calendario no informa el canal, se sugiere una señal argentina y se marca como probable.</p></div>
        <Link href="/live" className="section-link">Ver agenda <IconArrowRight size={15} /></Link>
      </div>
      {today.length ? <div className="fixture-grid">{today.map((fixture) => {
        const match = matchFixtureChannels(fixture, channels);
        return <FixtureCard key={fixture.id} match={match} />;
      })}</div> : agendaFailed ? <p className="agenda-empty agenda-error">No pudimos cargar la agenda: el proveedor de calendario no respondió. Los canales siguen disponibles en <Link className="text-link" href="/live">En vivo</Link>.</p> : <p className="agenda-empty">No hay partidos próximos en la agenda.</p>}
    </section>
  );
}

function VodSections({ rows }: { rows: Awaited<ReturnType<typeof getHomeRows>> }) {
  const movies = rows.filter((row) => row.catalog.type === "movie");
  const series = rows.filter((row) => row.catalog.type === "series");
  return <>
    {movies.map((row) => <PosterRow key={row.catalog.id} title={row.catalog.name || "Películas"} metas={row.metas} href="/peliculas" />)}
    {series.map((row) => <PosterRow key={row.catalog.id} title={row.catalog.name || "Series"} metas={row.metas} href="/series" />)}
  </>;
}

/** The Letterboxd watchlist, newest additions first. Nothing when not linked. */
async function WatchlistRow() {
  const library = await withTimeout(getLetterboxdLibrary(), 5000, "letterboxd").catch(() => null);
  if (!library || library.watchlist.length === 0) return null;
  return (
    <PosterRow
      title="Tu watchlist"
      subtitle={`De Letterboxd · ${library.watchlistTotal} películas`}
      metas={library.watchlist.slice(0, 20)}
      href="/peliculas?lista=watchlist"
    />
  );
}
