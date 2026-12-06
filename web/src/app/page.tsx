import { Suspense } from "react";
import Link from "next/link";
import FixtureCard, { TeamBadge } from "@/components/FixtureCard";
import HeroCarousel from "@/components/HeroCarousel";
import KickoffCountdown from "@/components/KickoffCountdown";
import PosterRow from "@/components/PosterRow";
import Rail from "@/components/Rail";
import SearchShortcut from "@/components/SearchShortcut";
import { requirePageSession } from "@/lib/auth";
import {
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

  return (
    <>
      <SearchShortcut />
      <Suspense fallback={<section className="home-hero" aria-busy="true" />}>
        <Hero rows={rows} />
      </Suspense>
      <main className="shell home-shell">
        <Suspense fallback={null}>
          <ContinueWatching scope={scope} />
        </Suspense>

        {canLive && (
          <Suspense fallback={null}>
            <NextMatch agenda={agenda} />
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
  return <HeroCarousel items={heroFrom(await rows)} />;
}

async function ContinueWatching({ scope }: { scope: string }) {
  // Where this viewer stopped, on any device. A title opened and abandoned at
  // second zero is not "continue watching"; neither is one already finished.
  const continueWatching = (await listProgress(scope).catch(() => []))
    .filter((item) => item.position > 0)
    .filter((item) => item.duration <= 0 || item.position / item.duration < 0.97)
    .slice(0, 14);
  if (continueWatching.length === 0) return null;
  return (
      <section className="row-section" aria-label="Seguir viendo">
        <div className="section-head">
          <div>
            <h2>Seguir viendo</h2>
            <p>Donde lo dejaste. Se guarda en el servidor, así que sigue igual en el otro aparato.</p>
          </div>
        </div>
        <Rail label="Seguir viendo">
          {continueWatching.map((item) => {
            const href =
              item.type === "series"
                ? `/watch/series/${encodeURIComponent(item.id)}${item.episode ? `?ep=${encodeURIComponent(item.episode)}` : ""}`
                : `/movie/${encodeURIComponent(item.id)}`;
            const percent = item.duration > 0 ? Math.min(100, Math.round((item.position / item.duration) * 100)) : 0;
            return (
              <Link key={`${item.type}:${item.id}:${item.episode ?? ""}`} href={href} className="poster-card">
                <div className="poster-art">
                  {item.poster ? (
                    <img src={item.poster} alt="" loading="lazy" referrerPolicy="no-referrer" />
                  ) : (
                    <span className="poster-fallback" aria-hidden="true">
                      <span>{item.type === "series" ? "SERIE" : "PELÍCULA"}</span>
                      {item.name}
                    </span>
                  )}
                  <span className="poster-play" aria-hidden="true"><IconPlay size={18} /></span>
                  <span className="poster-progress" style={{ width: `${percent}%` }} />
                </div>
                <div className="poster-copy">
                  <strong>{item.name}</strong>
                  <span>
                    {Math.floor(item.position / 60)} min · {percent}% visto
                  </span>
                </div>
              </Link>
            );
          })}
        </Rail>
      </section>
  );
}

async function NextMatch({ agenda }: { agenda: Promise<Agenda> }) {
  const { today, channels } = await agenda;
  // The next match with a configured channel is what a family link is opened
  // for, so it gets a band of its own instead of an empty welcome panel.
  const nextMatch = today
    .map((fixture) => matchFixtureChannels(fixture, channels))
    .find((match) => match.channels.length > 0);
  if (!nextMatch) return null;
  return (
      <section className="home-match" aria-labelledby="match-title">
        <div className="home-match-copy">
          <span className="eyebrow">
            {nextMatch.fixture.status === "live" ? (
              <>
                <i className="live-dot" /> Se está jugando
              </>
            ) : (
              <>Próximo partido con señal</>
            )}
          </span>
          <h1 id="match-title">
            {nextMatch.fixture.home} <span className="home-match-vs">vs</span> {nextMatch.fixture.away}
          </h1>
          <p>
            {nextMatch.fixture.league} · {formatKickoffTime(nextMatch.fixture.kickoff)} h
            {" · "}
            <KickoffCountdown kickoff={nextMatch.fixture.kickoff} />
            {nextMatch.inferred ? " · señal probable" : ""}
          </p>
          <div className="home-feature-actions">
            {nextMatch.channels.slice(0, 2).map((channel) => (
              <Link key={channel.id} className="btn btn-primary" href={`/watch/live/${channel.id}`}>
                <IconPlay size={16} /> {channel.name.length > 24 ? `${channel.name.slice(0, 23)}…` : channel.name}
              </Link>
            ))}
            <Link className="btn btn-ghost" href="/live">
              Ver toda la agenda <IconArrowRight size={15} />
            </Link>
          </div>
        </div>
        <div className="home-match-side">
          <div className="home-match-badges" aria-hidden="true">
            <TeamBadge name={nextMatch.fixture.home} size="lg" />
            <span className="home-match-vs-label">vs</span>
            <TeamBadge name={nextMatch.fixture.away} size="lg" />
          </div>
          <time dateTime={new Date(nextMatch.fixture.kickoff).toISOString()}>
            <strong>{formatKickoffTime(nextMatch.fixture.kickoff)}</strong>
            <span>hora argentina</span>
          </time>
        </div>
      </section>
    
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
              <span className="eyebrow"><IconFilm size={15} /> Tu espacio familiar</span>
              <h1 id="home-title">{canVod ? "Una biblioteca compartida, lista para explorar." : "Tu acceso familiar en vivo."}</h1>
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
        <div><span className="eyebrow">Agenda · no es una señal</span><h2 id="agenda-title">Fútbol próximo</h2><p>Partidos programados. Si el calendario no informa el canal, se sugiere una señal argentina y se marca como probable.</p></div>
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
