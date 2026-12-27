import Link from "next/link";
import type { CSSProperties } from "react";
import type { Fixture, FixtureMatch } from "@/lib/live/fixtures";
import { currentStatus, formatKickoff, formatKickoffTime } from "@/lib/live/fixtures";
import { officialOptions } from "@/lib/live/official";
import CopyMatchLink from "./CopyMatchLink";
import { IconPlay } from "./icons";

function initials(name: string): string {
  const clean = name
    .replace(/\b(club|atlético|atletico|de|del|la|el|los|las|ca|cf|fc|sc|afc|cd)\b/gi, " ")
    .trim();
  return clean
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

function hue(name: string): number {
  let value = 0;
  for (const char of name) value = (value * 31 + char.charCodeAt(0)) % 360;
  return value;
}

export function TeamBadge({ name, size = "md" }: { name: string; size?: "sm" | "md" | "lg" }) {
  return (
    <span
      className={`team-badge team-badge-${size}`}
      style={{ "--hue": hue(name) } as CSSProperties}
      aria-hidden
    >
      {initials(name) || "?"}
    </span>
  );
}

/** The club crest when the feed has one; initials on a colour otherwise. */
export function Crest({ name, src, size = "md" }: { name: string; src?: string; size?: "sm" | "md" | "lg" | "xl" }) {
  if (!src) return <TeamBadge name={name} size={size === "xl" ? "lg" : size} />;
  return <img className={`crest crest-${size}`} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" />;
}

function StatusLabel({ fixture }: { fixture: Fixture }) {
  const status = currentStatus(fixture);
  if (status === "live") {
    return <span className="live-tag">EN VIVO{fixture.clock ? ` · ${fixture.clock}` : ""}</span>;
  }
  if (status === "finished") return <span className="fx-muted">Final</span>;
  if (status === "postponed") return <span className="fx-muted">Postergado</span>;
  return <span className="fx-muted">{formatKickoff(fixture.kickoff)}</span>;
}

/**
 * What the card offers: the best channel, or where to watch it legally, or a
 * plain note. Never a dead button.
 */
function WatchAction({ match, size = "md" }: { match: FixtureMatch; size?: "md" | "sm" }) {
  const { fixture, channels, inferred } = match;
  // A result needs no button: the catalog keeps the finished event listed
  // for a while, but it only answers with an agenda page, never video.
  const status = currentStatus(fixture);
  if (status === "finished" || status === "postponed") return null;
  const first = channels[0];
  if (first) {
    return (
      <div className="fx-actions">
        <Link
          href={`/watch/live/${first.id}`}
          className={`btn btn-primary${size === "sm" ? " btn-sm" : " fx-watch"}`}
          title={`${first.name} · ${first.sourceName}`}
        >
          <IconPlay size={size === "sm" ? 13 : 15} /> Ver
        </Link>
        {(channels.length > 1 || inferred) && (
          <span
            className="fx-note"
            title={inferred ? "El calendario no informa el canal; se deduce por el torneo." : undefined}
          >
            {inferred ? "señal probable" : `+${channels.length - 1} señal${channels.length > 2 ? "es" : ""}`}
          </span>
        )}
      </div>
    );
  }
  const official = officialOptions(fixture);
  if (official.length > 0) {
    return (
      <div className="fx-actions">
        {official.map((option) => (
          <a
            key={option.name}
            href={option.url}
            target="_blank"
            rel="noreferrer"
            className="btn btn-ghost btn-sm"
            title={`Abrir ${option.name} (sitio oficial)`}
          >
            {option.name} <span aria-hidden>↗</span>
          </a>
        ))}
      </div>
    );
  }
  // Providers list a match only once it is on, so a later match is not
  // missing a signal yet: the page refreshes and the button shows up.
  if (status === "scheduled" && fixture.kickoff - Date.now() > 30 * 60_000) {
    return <span className="fx-note">Señal por confirmar</span>;
  }
  return <span className="fx-note">Sin señal en Fubol</span>;
}

function sideScore(fixture: Fixture, side: "home" | "away"): string | undefined {
  if (!fixture.score) return undefined;
  const [home, away] = fixture.score.split("-");
  return side === "home" ? home : away;
}

function hasStarted(fixture: Fixture): boolean {
  return currentStatus(fixture) !== "scheduled" && Boolean(fixture.score);
}

export default function FixtureCard({ match, variant = "card" }: { match: FixtureMatch; variant?: "card" | "row" }) {
  const { fixture } = match;
  const started = hasStarted(fixture);

  if (variant === "row") {
    const status = currentStatus(fixture);
    return (
      <article className="fx-row">
        <div className="fx-row-time">
          {status === "live" ? (
            <span className="live-tag">VIVO</span>
          ) : status === "finished" ? (
            <span className="fx-muted">Final</span>
          ) : (
            <time dateTime={new Date(fixture.kickoff).toISOString()}>{formatKickoffTime(fixture.kickoff)}</time>
          )}
        </div>
        <div className="fx-row-teams">
          {(["home", "away"] as const).map((side) => (
            <span key={side} className="fx-row-team">
              <Crest name={fixture[side]} src={side === "home" ? fixture.homeLogo : fixture.awayLogo} size="sm" />
              <span className="fx-row-name">{fixture[side]}</span>
              {started && <b>{sideScore(fixture, side)}</b>}
            </span>
          ))}
          <span className="fx-row-league">{fixture.league}</span>
        </div>
        <WatchAction match={match} size="sm" />
      </article>
    );
  }

  return (
    <article className="fx-card">
      <header className="fx-head">
        <span className="fx-league">{fixture.league}</span>
        <StatusLabel fixture={fixture} />
      </header>
      <div className="fx-teams">
        <div className="fx-team">
          <Crest name={fixture.home} src={fixture.homeLogo} size="lg" />
          <span>{fixture.home}</span>
        </div>
        <div className="fx-score">
          {started
            ? fixture.score?.replace("-", " – ")
            : fixture.source === "channel"
              ? "vs"
              : formatKickoffTime(fixture.kickoff)}
        </div>
        <div className="fx-team">
          <Crest name={fixture.away} src={fixture.awayLogo} size="lg" />
          <span>{fixture.away}</span>
        </div>
      </div>
      <WatchAction match={match} />
    </article>
  );
}

/** "Tu equipo": the family club's next match, front and centre. */
export function TeamSpotlight({ match }: { match: FixtureMatch }) {
  const { fixture } = match;
  const status = currentStatus(fixture);
  const active = status === "scheduled" || status === "live";
  return (
    <article className="fx-spotlight">
      <div className="fx-spot-crests" aria-hidden>
        <Crest name={fixture.home} src={fixture.homeLogo} size="xl" />
        <span className="fx-muted">{hasStarted(fixture) ? fixture.score?.replace("-", " – ") : "vs"}</span>
        <Crest name={fixture.away} src={fixture.awayLogo} size="xl" />
      </div>
      <div className="fx-spot-copy">
        <span className="fx-spot-meta">
          <StatusLabel fixture={fixture} />
          {fixture.league}
          {fixture.venue ? ` · ${fixture.venue}` : ""}
        </span>
        <h3>
          {fixture.home} vs {fixture.away}
        </h3>
        {active && match.channels.length === 0 && (
          <p className="fx-muted" role="status">
            Todavía no hay señal en Fubol. La página se actualiza cada dos minutos mientras la tenés a la vista.
          </p>
        )}
        {(match.channels.length > 0 || officialOptions(fixture).length > 0) && <WatchAction match={match} />}
        {active && <CopyMatchLink fixtureId={fixture.id} />}
      </div>
    </article>
  );
}
