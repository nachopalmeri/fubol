"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import Player, { readHostBook, type PlayerSource, type PlayerSubtitle } from "./Player";
import { orderForDevice } from "@/lib/live/host-health";
import { channelLabel, metaLine } from "@/lib/live/display-name";
import { IconAlert, IconRefresh, IconSpark } from "./icons";

interface SessionResponse {
  channel: {
    id: string;
    name: string;
    group: string;
    sourceName: string;
    logo?: string;
  };
  sources: (PlayerSource & { note?: string })[];
  failed: number;
  checkedAt: number;
  notes: string[];
}

export default function LiveWatch({ channelId }: { channelId: string }) {
  const [data, setData] = useState<SessionResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [setupUrl, setSetupUrl] = useState<string | null>(null);
  // The provider's own "wait N min": retried by itself when it ends, instead
  // of a second request right away that only extends the wait.
  const [busyUntil, setBusyUntil] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(1);
  const [nonce, setNonce] = useState(0);

  // The player library is only needed once a signal is found, but loading it
  // then added its download to every start. Fetch it while the server looks.
  useEffect(() => {
    void import("hls.js");
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSetupUrl(null);
    setBusyUntil(null);
    setAttempt(1);

    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

    // One silent retry: a cold origin or a restarted container fails the first
    // resolve, and asking the family to press "Reintentar" at kickoff is worse
    // than waiting two extra seconds.
    const load = async () => {
      for (let round = 1; round <= 2; round += 1) {
        if (cancelled) return;
        if (round > 1) setAttempt(round);
        try {
          const response = await fetch(`/api/live/session?channel=${encodeURIComponent(channelId)}`, {
            signal: controller.signal,
            cache: "no-store",
          });
          // A gateway timeout answers with an HTML page, not JSON.
          const body = (await response.json().catch(() => null)) as
            | (SessionResponse & { error?: string; code?: string; configureUrl?: string; retryAfterS?: number })
            | null;
          if (cancelled) return;
          if (!body) {
            throw new Error(
              response.status >= 500
                ? "El servidor tardó demasiado en abrir el canal. Probá de nuevo en unos segundos."
                : "No se pudo abrir el canal",
            );
          }
          if (body.code === "source_setup_required" && body.configureUrl) {
            try {
              const url = new URL(body.configureUrl);
              if (url.protocol === "https:") setSetupUrl(url.toString());
            } catch { /* Never render an invalid upstream action URL. */ }
          }
          if (body.code === "provider_busy") {
            setBusyUntil(Date.now() + Math.min(30 * 60, Math.max(15, body.retryAfterS ?? 60)) * 1000);
            setError(body.error ?? "El proveedor pidió esperar un momento.");
            setLoading(false);
            return;
          }
          if (!response.ok) throw new Error(body.error ?? "No se pudo abrir el canal");
          if (body.sources.length === 0 && round === 1) {
            await sleep(1400);
            continue;
          }
          // Copies on servers that kept failing on this device go last.
          setData({ ...body, sources: orderForDevice(body.sources, readHostBook(), Date.now()) });
          setLoading(false);
          return;
        } catch (reason) {
          if (cancelled || controller.signal.aborted) return;
          if (round === 1) {
            await sleep(1400);
            continue;
          }
          setError(reason instanceof Error ? reason.message : "No se pudo abrir el canal");
          setLoading(false);
          return;
        }
      }
    };
    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [channelId, nonce]);

  const retry = useCallback(() => setNonce((value) => value + 1), []);

  useEffect(() => {
    if (!busyUntil) return;
    const timer = setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= busyUntil) {
        clearInterval(timer);
        setNonce((value) => value + 1);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [busyUntil]);

  // When the player runs out of sources it asks for a new session by itself.
  // Bounded, so a channel that is really down ends in the error screen instead
  // of asking the provider for ever: 4 tries in 10 minutes, 20 s apart.
  const refreshes = useRef<number[]>([]);
  const refreshSession = useCallback(() => {
    const now = Date.now();
    const recent = refreshes.current.filter((at) => now - at < 10 * 60_000);
    if (recent.length >= 4 || (recent.length > 0 && now - recent[recent.length - 1]! < 20_000)) {
      refreshes.current = recent;
      return false;
    }
    refreshes.current = [...recent, now];
    setNonce((value) => value + 1);
    return true;
  }, []);
  useEffect(() => {
    refreshes.current = [];
  }, [channelId]);

  if (loading) {
    return (
      <div className="watch-loading">
        <div className="spinner" />
        <p>{attempt > 1 ? "Reintentando la señal…" : "Buscando la mejor señal…"}</p>
        <small>Se prueban todas las fuentes en paralelo. Tarda unos segundos.</small>
      </div>
    );
  }

  if (busyUntil) {
    const left = Math.max(0, Math.ceil((busyUntil - now) / 1000));
    return (
      <div className="watch-loading" role="status">
        <div className="spinner" />
        <p>El proveedor pidió esperar un momento</p>
        <small>
          {error} Reintento solo en {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}.
        </small>
      </div>
    );
  }

  if (error || !data || data.sources.length === 0) {
    // Only the provider's own setup answer means configuration; "no sources
    // configured" matched the old text check and sent people to the panel.
    const setupRequired = Boolean(setupUrl) || /necesita actualizarse/i.test(error ?? "");
    return (
      <div className="empty-state">
        <IconAlert size={30} />
        <h2>{setupRequired ? "Esta señal pide una configuración única" : "No pudimos abrir la señal"}</h2>
        <p>
          {setupRequired
            ? "El proveedor de este canal pide completar una verificación en el navegador (una vez). Después se guarda el manifest nuevo en Administración → Fuentes y el canal abre como cualquier otro."
            : error ?? (data?.notes.join(" · ") || "El canal no está disponible ahora.")}
        </p>
        <div className="page-actions">
          {setupUrl && (
            <a className="btn btn-primary" href={setupUrl} target="_blank" rel="noopener noreferrer">
              Abrir configuración del proveedor ↗
            </a>
          )}
          {setupRequired && (
            <Link className="btn btn-ghost" href="/admin?tab=sources">
              Ir a Administración
            </Link>
          )}
          <button className="btn btn-ghost" onClick={retry}>
            <IconRefresh size={16} /> Reintentar
          </button>
        </div>
        <p className="channel-note" style={{ marginTop: 14 }}>
          Mientras tanto, en <Link href="/live">En vivo</Link> están las señales públicas que
          funcionan sin configuración.
        </p>
      </div>
    );
  }

  const sources = data.sources.map((source) =>
    source.score === 0
      ? { ...source, label: `${source.label} · sin verificar` }
      : source,
  );
  const servers = new Set(sources.map((source) => source.host).filter(Boolean)).size;
  const spanishCount = sources.filter((source) => source.lang === "es").length;
  const subtitles: PlayerSubtitle[] = [];
  const best = data.sources[0];
  const originDelay =
    best && (best.edgeTrust === "measured" || best.edgeTrust === "extrapolated") ? best.edgeAgeS : null;

  return (
    <div className="watch">
      <Player
        sources={sources}
        mode="live"
        title={channelLabel(data.channel.name).name}
        subtitle={metaLine(data.channel.group, data.channel.sourceName)}
        storageKey={`live:${channelId}`}
        subtitles={subtitles}
        onExhausted={refreshSession}
        autoPlay
      />

      <div className="watch-status">
        <div className="watch-status-left">
          <span className="status-pill status-live">
            <i className="live-dot" /> {sources.length} fuente{sources.length === 1 ? "" : "s"}
          </span>
          {/* Copies on one server fall together; saying so sets expectations
              before the match instead of after the first cut. */}
          {spanishCount > 0 ? (
            <span className="chip" title="Copias que el proveedor o el audio marcan en castellano. Van primero.">
              Relato en español{spanishCount < sources.length ? ` · ${spanishCount} de ${sources.length}` : ""}
            </span>
          ) : null}
          {servers > 0 && sources.length > 1 ? (
            <span
              className="chip"
              title="Copias en servidores distintos. Si todas están en uno solo y ese servidor falla, caen juntas."
            >
              {servers === 1 ? "1 servidor, sin respaldo" : `${servers} servidores`}
            </span>
          ) : null}
          {/* Names what the number actually is. It used to read "Delay
              estimado", which the origin's playlist cannot support: it only
              knows how far its own publishing point is behind its own clock. */}
          {originDelay != null ? (
            <span className="chip" title="Medido sobre el playlist del origen. El reproductor suma su propio buffer.">
              Origen ~{Math.round(originDelay)} s detrás
            </span>
          ) : (
            <span className="chip chip-muted" title="El origen no publica PROGRAM-DATE-TIME utilizable.">
              El origen no informa su delay
            </span>
          )}
          {data.failed > 0 && <span className="chip chip-warn">{data.failed} descartada(s)</span>}
          <span className="chip chip-muted">
            Verificado {new Date(data.checkedAt).toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" })}
          </span>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={retry}>
          <IconSpark size={15} /> Reanalizar
        </button>
      </div>

      {data.notes.length > 0 && (
        <p className="watch-note">{data.notes.join(" · ")}</p>
      )}

      <div className="watch-tips">
        <div>
          <h3>Si se corta</h3>
          <p>
            Fubol cambia solo a otra fuente. Si no hay más, tocá “Reintentar”. El delay depende
            del origen: no se puede eliminar, solo elegir la señal más cercana al vivo.
          </p>
        </div>
        <div>
          <h3>Cómo se mide el delay</h3>
          <p>
            El chip del reproductor suma dos cosas: cuánto atrás publica el origen y cuánto
            buffer necesita el reproductor. Cuando el origen no publica su reloj, o publica uno
            imposible, se muestra solo el buffer y se aclara. No se inventa un número.
          </p>
        </div>
        <div>
          <h3>Para la familia</h3>
          <p>
            Un solo link: <code>/f/CODIGO</code>. Se abre en el navegador del celular, tablet o PC,
            sin instalar nada.
          </p>
        </div>
      </div>
    </div>
  );
}
