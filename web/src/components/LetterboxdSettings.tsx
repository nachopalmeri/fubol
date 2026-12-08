"use client";

import { useEffect, useState } from "react";

/** Admin panel block: which Letterboxd profile feeds the watchlist and "vistas". */
export default function LetterboxdSettings() {
  const [user, setUser] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/admin/letterboxd", { cache: "no-store" })
      .then((response) => response.json() as Promise<{ user: string | null }>)
      .then((body) => {
        setSaved(body.user);
        setUser(body.user ?? "");
      })
      .catch(() => undefined);
  }, []);

  async function save(value: string) {
    setBusy(true);
    setStatus(null);
    try {
      const response = await fetch("/api/admin/letterboxd", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ user: value }),
      });
      const body = (await response.json()) as { user?: string | null; diary?: number; watchlist?: number | null; matched?: number | null; pending?: boolean; error?: string };
      if (!response.ok) throw new Error(body.error ?? "No se pudo guardar");
      setSaved(body.user ?? null);
      setUser(body.user ?? "");
      setStatus(
        body.user && body.pending
          ? "Conectado. Letterboxd está respondiendo lento: la watchlist se va a cargar sola en unos minutos."
          : body.user
          ? `Conectado: ${body.diary ?? 0} películas en el diario reciente${
              body.watchlist ? ` y ${body.matched ?? 0} de ${body.watchlist} de la watchlist encontradas en el catálogo` : ""
            }.`
          : "Desconectado.",
      );
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "No se pudo guardar");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>Letterboxd</h2>
          <p>
            Tu watchlist aparece en Inicio y en Películas, y lo que registrás como visto se marca. Es solo lectura:
            Letterboxd no tiene API pública para anotar desde acá.
          </p>
        </div>
        {saved && <span className="tag tag-on">@{saved}</span>}
      </div>
      <form
        className="field-row"
        onSubmit={(event) => {
          event.preventDefault();
          void save(user);
        }}
      >
        <input
          className="input"
          value={user}
          onChange={(event) => setUser(event.target.value)}
          placeholder="Usuario o link del perfil (letterboxd.com/…)"
          aria-label="Usuario de Letterboxd"
        />
        <button className="btn btn-primary btn-sm" disabled={busy}>
          {busy ? "Conectando…" : "Conectar"}
        </button>
        {saved && (
          <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void save("")}>
            Desconectar
          </button>
        )}
      </form>
      {status && <p className="muted" style={{ marginTop: 10 }}>{status}</p>}
    </section>
  );
}
