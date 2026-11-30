"use client";

import { useEffect, useRef, useState } from "react";
import { LiveRaw } from "@/utils/live";

const C = { noInput: "#ff5c5c", noOutput: "#ffb340", noPower: "#7aa7ff", logicDisable: "#999" } as Record<string, string>;
type Layer = "problems" | "units" | "enemies";

/** Map image from the game + canvas overlay. One <canvas>, redrawn per tick. */
export default function LiveMap({ raw, highlight }: { raw: LiveRaw; highlight?: string | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const img = useRef<HTMLImageElement | null>(null);
  const [mapVer, setMapVer] = useState(-1);
  const [view, setView] = useState({ x: 0, y: 0, s: 1 });
  const [layers, setLayers] = useState<Record<Layer, boolean>>({ problems: true, units: true, enemies: true });
  const [hover, setHover] = useState<string | null>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const W = raw.world?.width ?? 0, H = raw.world?.height ?? 0;

  // reload the map image only when the mod rewrites it
  useEffect(() => {
    const v = raw.world?.mapVersion ?? 0;
    if (v === mapVer) return;
    const i = new Image();
    i.onload = () => { img.current = i; setMapVer(v); };
    i.src = `/api/live/map?v=${v}`;
  }, [raw.world?.mapVersion]);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const fit = () => {
    const c = canvas.current;
    if (!c || !W || !c.clientWidth || !c.clientHeight) return;
    const s = Math.min(c.clientWidth / W, c.clientHeight / H);
    setView({ x: (c.clientWidth - W * s) / 2, y: (c.clientHeight - H * s) / 2, s });
  };
  // refit whenever the panel changes size (split screen, window resize, tab switch)
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ro = new ResizeObserver(() => setSize({ w: c.clientWidth, h: c.clientHeight }));
    ro.observe(c);
    return () => ro.disconnect();
  }, []);
  useEffect(fit, [W, H, size.w, size.h]);

  useEffect(() => {
    const c = canvas.current;
    if (!c || !W) return;
    const dpr = window.devicePixelRatio || 1;
    if (!c.clientWidth || !c.clientHeight) return;
    if (c.width !== Math.round(c.clientWidth * dpr) || c.height !== Math.round(c.clientHeight * dpr)) {
      c.width = Math.round(c.clientWidth * dpr);
      c.height = Math.round(c.clientHeight * dpr);
    }
    const g = c.getContext("2d")!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, c.clientWidth, c.clientHeight);
    g.save();
    g.translate(view.x, view.y);
    g.scale(view.s, view.s);
    g.imageSmoothingEnabled = false;
    if (img.current) g.drawImage(img.current, 0, 0, W, H);
    // game y grows upward; image row 0 is the top
    const px = (x: number) => x + 0.5, py = (y: number) => H - y - 0.5;
    const r = Math.max(0.6, 3 / view.s);
    if (layers.problems)
      for (const p of raw.problems) {
        g.fillStyle = C[p.status] ?? "#fff";
        g.globalAlpha = highlight && !highlight.startsWith(p.block) ? 0.25 : 0.9;
        g.beginPath(); g.arc(px(p.x), py(p.y), r * 1.3, 0, 7); g.fill();
      }
    g.globalAlpha = 1;
    if (layers.units)
      for (const u of raw.units?.list ?? []) {
        g.fillStyle = u.hp < 0.3 ? "#ff5c5c" : u.ctrl === "player" ? "#ffd37f" : "#4cd17a";
        g.fillRect(px(u.x) - r / 2, py(u.y) - r / 2, r, r);
      }
    if (layers.enemies)
      for (const [x, y] of raw.enemies?.list ?? []) {
        g.strokeStyle = "#ff3030"; g.lineWidth = r / 2;
        g.beginPath(); g.moveTo(px(x) - r, py(y) - r); g.lineTo(px(x) + r, py(y) + r); g.moveTo(px(x) + r, py(y) - r); g.lineTo(px(x) - r, py(y) + r); g.stroke();
      }
    const core = raw.waves?.core;
    if (core) { g.strokeStyle = "#ffd37f"; g.lineWidth = r / 1.5; g.strokeRect(px(core.x) - 2, py(core.y) - 2, 4, 4); }
    g.restore();
  }, [raw, view, layers, mapVer, highlight, size]);

  const toTile = (e: React.MouseEvent) => {
    const rect = canvas.current!.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left - view.x) / view.s);
    const y = H - 1 - Math.floor((e.clientY - rect.top - view.y) / view.s);
    return [x, y] as const;
  };

  return (
    <div className="absolute inset-0">
      <canvas
        ref={canvas}
        className="absolute inset-0 w-full h-full cursor-grab"
        onWheel={(e) => {
          const rect = canvas.current!.getBoundingClientRect();
          const mx = e.clientX - rect.left, my = e.clientY - rect.top;
          const k = e.deltaY < 0 ? 1.2 : 1 / 1.2;
          setView((v) => ({ s: v.s * k, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k }));
        }}
        onMouseDown={(e) => (drag.current = { x: e.clientX, y: e.clientY })}
        onMouseUp={() => (drag.current = null)}
        onMouseLeave={() => { drag.current = null; setHover(null); }}
        onMouseMove={(e) => {
          if (drag.current) {
            const dx = e.clientX - drag.current.x, dy = e.clientY - drag.current.y;
            drag.current = { x: e.clientX, y: e.clientY };
            setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
            return;
          }
          const [x, y] = toTile(e);
          const near = (a: number, b: number) => Math.abs(a - x) <= 1 && Math.abs(b - y) <= 1;
          const p = raw.problems.find((q) => near(q.x, q.y));
          const u = raw.units?.list.find((q) => near(q.x, q.y));
          const en = raw.enemies?.list?.find(([a, b]) => near(a, b));
          setHover(`${x}, ${y}` + (p ? ` · ${p.block}: ${p.status}` : "") + (u ? ` · ${u.type} #${u.id} ${Math.round(u.hp * 100)}%` : "") + (en ? ` · enemy ${en[2]}` : ""));
        }}
      />
      <div className="absolute top-2 left-2 flex gap-1 text-xs">
        <button onClick={fit} className="px-2 py-0.5 rounded border bg-background/80 border-surface-a30">fit</button>
        {(Object.keys(layers) as Layer[]).map((l) => (
          <button key={l} onClick={() => setLayers((s) => ({ ...s, [l]: !s[l] }))} className={`px-2 py-0.5 rounded border bg-background/80 ${layers[l] ? "border-primary" : "border-surface-a30 opacity-60"}`}>{l}</button>
        ))}
      </div>
      {hover && <div className="absolute bottom-2 left-2 text-xs bg-background/80 rounded px-2 py-1">{hover}</div>}
      {!img.current && <div className="absolute inset-0 flex items-center justify-center text-surface-a50">Waiting for map image from the mod…</div>}
    </div>
  );
}
