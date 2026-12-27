"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { channelLabel, metaLine, sectionLabel } from "@/lib/live/display-name";
import { IconRefresh, IconSearch, IconTv } from "./icons";

interface ChannelItem {
  id: string;
  name: string;
  group: string;
  logo?: string;
  sourceName: string;
  kind: string;
}

interface ChannelsResponse {
  total: number;
  channels: ChannelItem[];
}

function topGroups(channels: ChannelItem[]) {
  const counts = new Map<string, number>();
  for (const channel of channels) {
    counts.set(channel.group, (counts.get(channel.group) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
}

const REFRESH_MS = 2 * 60_000;

export function LiveRefresh() {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.hidden || Date.now() - last < REFRESH_MS) return;
      last = Date.now();
      router.refresh();
    };
    const timer = window.setInterval(refresh, REFRESH_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router]);
  return null;
}

export default function ChannelBrowser({ refreshedAt }: { refreshedAt: number }) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const search = query.trim();
  const [result, setResult] = useState<{
    search: string;
    data: ChannelsResponse;
    groups: [string, number][];
  } | null>(null);
  const [failedSearch, setFailedSearch] = useState<string | null>(null);
  const current = result?.search === search ? result : null;
  const data = current?.data;
  const groups = current?.groups ?? [];
  const failed = failedSearch === search;
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(
      () => {
        setFailedSearch(null);
        const params = new URLSearchParams({ limit: "1500" });
        if (search) params.set("q", search);
        fetch(`/api/live/channels?${params.toString()}`, {
          signal: controller.signal,
          cache: "no-store",
        })
          .then(async (response) => {
            const body = (await response.json()) as ChannelsResponse;
            if (controller.signal.aborted) return;
            if (!response.ok || !Array.isArray(body.channels)) throw new Error("Invalid channel response");
            const groups = topGroups(body.channels);
            setResult({ search, data: body, groups });
            setGroup((selected) => groups.some(([name]) => name === selected) ? selected : null);
          })
          .catch(() => {
            if (!controller.signal.aborted) setFailedSearch(search);
          });
      },
      search ? 280 : 0,
    );

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [search, nonce, refreshedAt]);

  const visible = useMemo(
    () => (data?.channels ?? []).filter((channel) => (group ? channel.group === group : true)),
    [data, group],
  );

  return (
    <section className="channel-browser">
      <div className="channel-toolbar">
        <div className="channel-search">
          <IconSearch size={16} />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setGroup(null);
              setQuery(event.target.value);
            }}
            placeholder="Buscar canal o grupo…"
            aria-label="Buscar canal"
          />
        </div>
        <button className="icon-btn" onClick={() => router.refresh()} aria-label="Recargar canales y agenda">
          <IconRefresh size={17} />
        </button>
      </div>

      {groups.length > 1 && (
        <div className="group-chips">
          <button className="group-chip" data-active={group === null} onClick={() => setGroup(null)}>
            Todos
          </button>
          {groups.map(([name, count]) => (
            <button
              key={name}
              className="group-chip"
              data-active={group === name}
              onClick={() => setGroup(group === name ? null : name)}
            >
              {sectionLabel(name)} · {count}
            </button>
          ))}
        </div>
      )}

      {failed && (
        <div className="channel-note" role="status">
          <p>{visible.length
            ? "No se pudo actualizar la lista. Seguís viendo los últimos canales disponibles."
            : "No se pudieron cargar los canales."}</p>
          <button className="btn btn-ghost btn-sm" onClick={() => setNonce((value) => value + 1)}>
            Reintentar
          </button>
        </div>
      )}

      {failed && !visible.length ? null : !data ? (
        <div className="watch-loading" style={{ minHeight: 220, border: 0, background: "transparent" }}>
          <div className="spinner" />
          <p>Cargando canales…</p>
        </div>
      ) : visible.length === 0 ? (
        <div className="empty-state" style={{ border: 0, padding: "28px 12px" }}>
          <IconTv size={26} />
          <p>
            {data?.total === 0
              ? "Todavía no hay fuentes de vivo configuradas."
              : "No encontramos canales con esa búsqueda."}
          </p>
        </div>
      ) : (
        <>
          <div className="channel-grid">
            {visible.map((channel) => {
              const label = channelLabel(channel.name);
              const tags = [label.region, label.quality].filter(Boolean).join(" · ");
              return (
                <Link key={channel.id} href={`/watch/live/${channel.id}`} className="channel-card" title={channel.name}>
                  <span className="channel-logo">
                    {channel.logo ? (
                      <img src={channel.logo} alt="" loading="lazy" referrerPolicy="no-referrer" />
                    ) : (
                      label.name.slice(0, 2).toUpperCase()
                    )}
                  </span>
                  <span className="channel-meta">
                    <strong>{label.name}</strong>
                    <span>
                      {tags ? `${tags} · ` : ""}
                      {metaLine(channel.group, channel.sourceName)}
                    </span>
                  </span>
                </Link>
              );
            })}
          </div>
          <p className="channel-note">
            {visible.length} de {data?.total ?? 0} canales
            {query ? ` para “${query}”` : ""}. Al abrir uno se prueban las fuentes en paralelo.
          </p>
        </>
      )}
    </section>
  );
}
