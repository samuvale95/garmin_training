"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { MOODS, STAGES, FORMS } from "./fiato-model";
import type { Look, createFiato } from "./fiato-webgl";
import s from "./fiato.module.css";

type Renderer = NonNullable<ReturnType<typeof createFiato>>;

export const describe = (look: Look) =>
  `Fiato, ${look.form ? FORMS[look.form].name : STAGES[look.stage - 1].toLowerCase()} · ${MOODS[look.mood].title}`;

export function FiatoStage({ look, interactive = false, label }: { look: Look; interactive?: boolean; label?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLCanvasElement>(null);
  const input = useRef({ x: 0, y: 0, tappedAt: -Infinity });
  const appearance = useRef(look);
  const refresh = useRef<() => void>(() => {});
  const [engine, setEngine] = useState<"loading" | "webgl" | "png">("loading");
  const key = JSON.stringify(look);

  useEffect(() => {
    appearance.current = JSON.parse(key) as Look;
    refresh.current();
  }, [key]);

  useEffect(() => {
    const host = box.current;
    const canvas = surface.current;
    if (!host || !canvas) return;

    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let renderer: Renderer | null = null;
    let visible = false;
    let disposed = false;
    let loading = false;
    let failed = false;
    let frameId = 0;
    let last = 0;
    let time = 0;
    let measuredAt = 0;
    let measuredFrames = 0;

    function stop() {
      cancelAnimationFrame(frameId);
      frameId = 0;
      last = 0;
      measuredAt = 0;
      measuredFrames = 0;
      host!.dataset.running = "false";
    }

    function draw(now: number, still: boolean) {
      const dt = last ? Math.min((now - last) / 1000, 0.05) : 1 / 60;
      last = now;
      time += dt;
      const { x, y, tappedAt } = input.current;
      renderer?.draw({ look: appearance.current, x, y, tap: Math.min(1, (now - tappedAt) / 1000), time, dt, still });
    }

    function frame(now: number) {
      frameId = 0;
      if (!renderer || !visible || document.hidden || motion.matches) return;
      draw(now, false);
      if (!measuredAt) measuredAt = now;
      else if (now - measuredAt >= 900) {
        host!.dataset.fps = String(Math.round(measuredFrames * 1000 / (now - measuredAt)));
        measuredAt = now;
        measuredFrames = 0;
      }
      measuredFrames++;
      frameId = requestAnimationFrame(frame);
    }

    function resize() {
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.max(1, Math.round(Math.min(720, canvas!.clientWidth * ratio)));
      const height = Math.max(1, Math.round(width * canvas!.clientHeight / Math.max(1, canvas!.clientWidth)));
      if (canvas!.width !== width) canvas!.width = width;
      if (canvas!.height !== height) canvas!.height = height;
    }

    function fallback() {
      failed = true;
      stop();
      renderer?.dispose();
      renderer = null;
      setEngine("png");
    }

    async function init() {
      if (loading || renderer || failed) return;
      loading = true;
      try {
        const { createFiato } = await import("./fiato-webgl");
        if (disposed || failed) return;
        renderer = createFiato(canvas!);
        if (!renderer) {
          fallback();
          return;
        }
        resize();
        draw(performance.now(), true);
        setEngine("webgl");
        sync();
      } catch {
        if (!disposed) fallback();
      }
    }

    function sync() {
      if (!visible || document.hidden) {
        stop();
        return;
      }
      if (!renderer) {
        void init();
        return;
      }
      if (motion.matches) {
        stop();
        draw(performance.now(), true);
      } else if (!frameId) {
        host!.dataset.running = "true";
        frameId = requestAnimationFrame(frame);
      }
    }

    const intersection = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      sync();
    });
    const dimensions = new ResizeObserver(() => {
      if (!renderer) return;
      resize();
      // Cambiare misura svuota il canvas: si ridisegna subito.
      draw(performance.now(), motion.matches);
      sync();
    });
    intersection.observe(host);
    dimensions.observe(host);
    refresh.current = sync;
    motion.addEventListener("change", sync);
    document.addEventListener("visibilitychange", sync);
    canvas.addEventListener("webglcontextlost", fallback);

    return () => {
      disposed = true;
      stop();
      intersection.disconnect();
      dimensions.disconnect();
      motion.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", sync);
      canvas.removeEventListener("webglcontextlost", fallback);
      renderer?.dispose();
      refresh.current = () => {};
    };
  }, []);

  function follow(event: PointerEvent<HTMLDivElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    input.current.x = (event.clientX - bounds.left) / bounds.width * 2 - 1;
    input.current.y = 1 - (event.clientY - bounds.top) / bounds.height * 2;
  }

  function lookAhead() {
    input.current.x = 0;
    input.current.y = 0;
  }

  const description = label ?? describe(look);
  return (
    <div
      ref={box}
      className={s.stage}
      data-engine={engine}
      data-mood={look.mood}
      data-stage={look.stage}
      data-form={look.form ?? "base"}
      role={interactive ? undefined : "img"}
      aria-label={interactive ? undefined : description}
      onPointerMove={follow}
      onPointerDown={follow}
      onPointerLeave={lookAhead}
      onPointerCancel={lookAhead}
      onPointerUp={(event) => { if (event.pointerType === "touch") lookAhead(); }}
    >
      {engine === "png" && <Image src={`/fiato/${MOODS[look.mood].png}.png`} alt="" aria-hidden fill unoptimized loading="eager" sizes="(min-width: 860px) 430px, 360px" className={s.png} />}
      <canvas ref={surface} aria-hidden="true" className={s.canvas} />
      {interactive && (
        <button type="button" className={s.tickle} data-track="fiato.tickle" aria-label="Fai il solletico a Fiato"
          onClick={() => { input.current.tappedAt = performance.now(); }}>
          <span className={s.srOnly}>{description}</span>
        </button>
      )}
    </div>
  );
}

// Le miniature (collezione, negozio, foto di fine ciclo) sono immagini ferme disegnate
// da un solo contesto WebGL condiviso: la pagina ne tiene vivo uno per le miniature.
const cache = new Map<string, string>();
let studio: { canvas: HTMLCanvasElement; renderer: Renderer } | null = null;

async function snapshot(key: string): Promise<string> {
  const hit = cache.get(key);
  if (hit) return hit;
  const { createFiato } = await import("./fiato-webgl");
  if (!studio || studio.renderer.gl.isContextLost()) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 420;
    const renderer = createFiato(canvas);
    if (!renderer) return "";
    studio = { canvas, renderer };
  }
  studio.renderer.draw({ look: JSON.parse(key) as Look, x: 0, y: 0, tap: 1, time: 0, dt: 0.016, still: true });
  const url = studio.canvas.toDataURL("image/png");
  cache.set(key, url);
  return url;
}

export function FiatoPicture({ look, alt = "", className }: { look: Look; alt?: string; className?: string }) {
  const key = JSON.stringify(look);
  const [picture, setPicture] = useState({ key: "", url: "" });

  useEffect(() => {
    let live = true;
    void snapshot(key).then((url) => { if (live) setPicture({ key, url }); });
    return () => { live = false; };
  }, [key]);

  const url = picture.key === key ? picture.url : "";
  // eslint-disable-next-line @next/next/no-img-element -- immagine generata in pagina (data URL)
  return url ? <img src={url} alt={alt} width={420} height={420} className={`${s.picture} ${className ?? ""}`} />
    : <span className={`${s.picture} ${className ?? ""}`} aria-hidden="true" />;
}
