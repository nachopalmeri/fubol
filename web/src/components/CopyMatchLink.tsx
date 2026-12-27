"use client";

import { useEffect, useState } from "react";
import { IconCheck, IconCopy } from "./icons";

export default function CopyMatchLink({ fixtureId }: { fixtureId: string }) {
  const [state, setState] = useState<"ready" | "copied" | "manual">("ready");
  const href = `/live?partido=${encodeURIComponent(fixtureId)}`;

  useEffect(() => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("ready"), 3000);
    return () => window.clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      setState("copied");
    } catch {
      setState("manual");
    }
  }

  if (state === "manual") {
    return <a className="btn btn-ghost btn-sm" href={href}>Abrir enlace del partido para copiarlo</a>;
  }
  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={copy} aria-live="polite">
      {state === "copied" ? <><IconCheck size={14} /> Enlace copiado</> : <><IconCopy size={14} /> Copiar enlace del partido</>}
    </button>
  );
}
