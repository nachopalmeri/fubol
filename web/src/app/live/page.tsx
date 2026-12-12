import type { Metadata } from "next";
import Link from "next/link";
import ChannelBrowser, { LiveRefresh } from "@/components/ChannelBrowser";
import FixtureCard, { TeamSpotlight } from "@/components/FixtureCard";
import {
  currentStatus,
  dateKeyInTz,
  getFavoriteFixtures,
  getFixtures,
  liveFixtures,
  matchFixtureChannels,
  mergeChannelFixtures,
  sameTeam,
  type Fixture,
} from "@/lib/live/fixtures";
import { getAllChannels } from "@/lib/live/sources";
import { env } from "@/lib/env";
import { requirePageSession } from "@/lib/auth";
import { withTimeout } from "@/lib/http";
import { IconBall, IconSettings, IconSpark } from "@/components/icons";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "En vivo",
  description: "Partidos en curso, tu equipo, la agenda y los canales.",
};

function dayLabel(key: string, sampleKickoff: number): string {
  const timeZone = env.timezone;
  const today = dateKeyInTz(new Date(), timeZone);
  const tomorrow = dateKeyInTz(new Date(Date.now() + 86_400_000), timeZone);
  if (key === today) return "Hoy";
  if (key === tomorrow) return "Mañana";
  const formatted = new Intl.DateTimeFormat("es-AR", { timeZone, weekday: "long", day: "numeric" }).format(
    new Date(sampleKickoff),
  );
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

function sameMatch(a: Fixture, b: Fixture): boolean {
  return (
    Math.abs(a.kickoff - b.kickoff) < 86_400_000 &&
    ((sameTeam(a.home, b.home) && sameTeam(a.away, b.away)) || (sameTeam(a.home, b.away) && sameTeam(a.away, b.home)))
  );
}

export default async function LivePage({ searchParams }: {
  searchParams: Promise<{ partido?: string | string[] }>;
}) {
  const { partido } = await searchParams;
  const session = await requirePageSession("live");
  const [fixturesResult, channelsResult, favoritesResult] = await Promise.allSettled([
    withTimeout(getFixtures({ daysBack: 0, daysForward: 2 }), 15000, "fixtures"),
    withTimeout(getAllChannels(), 9000, "channels"),
    withTimeout(getFavoriteFixtures(), 9000, "favorites"),
  ]);
  // A failure and an empty result read differently: "no hay fútbol hoy" is not
  // "el proveedor no respondió".
  const agendaFailed = fixturesResult.status === "rejected";
  const channelsFailed = channelsResult.status === "rejected";
  const channels = channelsResult.status === "fulfilled" ? channelsResult.value : [];
  const favorites = favoritesResult.status === "fulfilled" ? favoritesResult.value : [];
  const fixtures = mergeChannelFixtures(fixturesResult.status === "fulfilled" ? fixturesResult.value : [], channels);

  const now = Date.now();
  const live = liveFixtures(fixtures, now);
  const isAdmin = session.role === "admin";
  const match = (fixture: Fixture) => matchFixtureChannels(fixture, channels);

  // The agenda shows what is not already on the live shelf: upcoming first,
  // then today's results.
  const upcoming = fixtures.filter((fixture) => currentStatus(fixture, now) !== "live");
  const groups = new Map<string, Fixture[]>();
  for (const fixture of upcoming) {
    const key = dateKeyInTz(new Date(fixture.kickoff), env.timezone);
    groups.set(key, [...(groups.get(key) ?? []), fixture]);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => a.localeCompare(b));
  const rank = (fixture: Fixture) => (currentStatus(fixture, now) === "scheduled" ? 0 : 1);

  // Prefer the agenda's copy of the favourite's match: it carries the channels
  // matched from the catalog under the same id the rest of the page uses.
  // A shared link belongs to one event, even when the favourite moves on
  // to its next match or the provider changes the channel ID.
  const shared = fixtures.find((fixture) => fixture.id === partido)
    ?? favorites.find((fixture) => fixture.id === partido);
  const spotlight = favorites
    .map((favorite) => fixtures.find((fixture) => sameMatch(fixture, favorite)) ?? favorite)
    .filter((fixture) => !shared || !sameMatch(fixture, shared));

  return (
    <main className="shell live-page">
      <header className="live-head">
        <h1>En vivo</h1>
        <LiveRefresh />
        {isAdmin && (
          <Link href="/admin" className="btn btn-ghost btn-sm">
            <IconSettings size={15} /> Fuentes
          </Link>
        )}
      </header>

      {partido !== undefined && (
        <section className="live-sec" aria-labelledby="shared-title">
          <h2 id="shared-title">Partido compartido</h2>
          {shared ? (
            <TeamSpotlight key={shared.id} match={match(shared)} />
          ) : (
            <p className="fx-muted" role="status">
              {agendaFailed || favoritesResult.status === "rejected"
                ? "No pudimos consultar el partido. Volvemos a intentar en dos minutos."
                : "Este partido ya no figura en la agenda."}
            </p>
          )}
        </section>
      )}

      <section className="live-sec" aria-labelledby="now-title">
        <h2 id="now-title">Ahora en cancha</h2>
        {live.length > 0 ? (
          <div className="fx-shelf">
            {live.map((fixture) => (
              <FixtureCard key={fixture.id} match={match(fixture)} />
            ))}
          </div>
        ) : (
          <p className="fx-muted live-empty">No hay partidos en curso. Abajo está lo que viene.</p>
        )}
      </section>

      {spotlight.length > 0 && (
        <section className="live-sec" aria-labelledby="team-title">
          <h2 id="team-title">Tu equipo</h2>
          <div className="fx-spot-list">
            {spotlight.map((fixture) => (
              <TeamSpotlight key={fixture.id} match={match(fixture)} />
            ))}
          </div>
        </section>
      )}

      <section className="live-sec" aria-labelledby="agenda-title">
        <h2 id="agenda-title">Agenda</h2>
        {ordered.length === 0 ? (
          <div className="empty-state">
            <IconBall size={28} />
            <h3>{agendaFailed ? "No pudimos cargar la agenda" : "Sin partidos en la agenda"}</h3>
            <p>
              {agendaFailed
                ? "El calendario no respondió a tiempo. Los canales de abajo funcionan igual."
                : "No hay partidos de estos torneos en los próximos días."}
            </p>
          </div>
        ) : (
          ordered.map(([key, dayFixtures]) => {
            const sorted = [...dayFixtures].sort((a, b) => rank(a) - rank(b) || a.kickoff - b.kickoff);
            const sample = sorted[0];
            if (!sample) return null;
            const label = dayLabel(key, sample.kickoff);
            const list = (
              <div className="fx-list">
                {sorted.map((fixture) => (
                  <FixtureCard key={fixture.id} match={match(fixture)} variant="row" />
                ))}
              </div>
            );
            // Later days fold away so the channel grid is not buried on a
            // phone under tomorrow's whole program.
            if (label !== "Hoy") {
              return (
                <details className="fx-day fx-day-later" key={key}>
                  <summary>
                    <h3>{label}</h3>
                    <span className="fx-muted">
                      {sorted.length} partido{sorted.length === 1 ? "" : "s"}
                    </span>
                  </summary>
                  {list}
                </details>
              );
            }
            return (
              <div className="fx-day" key={key}>
                <h3>{label}</h3>
                {list}
              </div>
            );
          })
        )}
      </section>

      <section className="live-sec" aria-labelledby="channels-title">
        <h2 id="channels-title">Canales</h2>
        {channels.length === 0 ? (
          <div className="empty-inline">
            <span className="empty-icon">
              <IconSpark size={20} />
            </span>
            <div>
              <h3>{channelsFailed ? "No pudimos cargar los canales" : "No hay canales cargados"}</h3>
              <p>
                {channelsFailed
                  ? "Las fuentes no respondieron a tiempo. Volvé a cargar la página en unos segundos."
                  : isAdmin
                    ? "Agregá una lista M3U, una cuenta Xtream, un HLS directo o un addon desde el panel."
                    : "Pedile a quien administra que agregue una fuente de vivo."}
              </p>
            </div>
          </div>
        ) : (
          <ChannelBrowser refreshedAt={now} />
        )}
      </section>
    </main>
  );
}
