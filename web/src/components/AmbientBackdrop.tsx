"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Fondo de la portada que sigue al foco: cuando el mouse o el control remoto
 * se apoya sobre una tarjeta con `data-backdrop`, el fondo fijo de atrás pasa
 * a esa imagen con un fundido. Así la pantalla toma el color del título que
 * estás mirando, como en la app de Apple TV, sin mover nada de lugar.
 *
 * La imagen se precarga antes de cambiar, para que nunca se vea un fondo en
 * blanco, y un retraso corto evita parpadeos al pasar el mouse por una fila.
 */
const SETTLE_MS = 140;

export default function AmbientBackdrop({ initial }: { initial?: string }) {
  const [layers, setLayers] = useState<{ a?: string; b?: string; front: "a" | "b" }>({ a: initial, front: "a" });
  const current = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const show = (src: string) => {
      if (!src || src === current.current) return;
      current.current = src;
      const probe = new Image();
      probe.referrerPolicy = "no-referrer";
      probe.onload = () => {
        if (current.current !== src) return;
        setLayers((prev) => (prev.front === "a" ? { ...prev, b: src, front: "b" } : { ...prev, a: src, front: "a" }));
      };
      probe.src = src;
    };
    const onEnter = (event: Event) => {
      const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-backdrop]") : null;
      const src = target?.dataset.backdrop;
      if (!src) return;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => show(src), SETTLE_MS);
    };
    document.addEventListener("pointerover", onEnter);
    document.addEventListener("focusin", onEnter);
    return () => {
      document.removeEventListener("pointerover", onEnter);
      document.removeEventListener("focusin", onEnter);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  if (!layers.a && !layers.b) return null;
  return (
    <div className="ambient" aria-hidden="true">
      {layers.a ? <img src={layers.a} alt="" referrerPolicy="no-referrer" data-front={layers.front === "a"} /> : null}
      {layers.b ? <img src={layers.b} alt="" referrerPolicy="no-referrer" data-front={layers.front === "b"} /> : null}
    </div>
  );
}
