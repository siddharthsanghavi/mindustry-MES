"use client";

import { useEffect, useState } from "react";

type Row = { t: number; w: number; p: [number, number, number, number]; run: Record<string, number[]>; core: Record<string, number>; u: number; e: number };

/** Lightweight SVG sparklines from the mod's per-sector history file. */
export default function LiveTrends({ historyKey }: { historyKey: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [n, setN] = useState(360); // 360 × 10s = 1 hour
  const [item, setItem] = useState("silicon");

  useEffect(() => {
    let stop = false;
    const load = async () => {
      const r = await (await fetch(`/api/live/history?key=${historyKey}&n=${n}`, { cache: "no-store" })).json();
      if (!stop && r.ok) setRows(r.rows);
    };
    load();
    const id = setInterval(load, 10000);
    return () => { stop = true; clearInterval(id); };
  }, [historyKey, n]);

  if (rows.length < 2) return <div className="p-6 text-surface-a50">Collecting history… (one sample every 10s)</div>;

  const items = Object.keys(rows[rows.length - 1].core);
  const run = rows.map((r) => {
    let c = 0, a = 0;
    for (const v of Object.values(r.run)) { c += v[0]; a += v[1]; }
    return c ? (a / c) * 100 : 0;
  });
  // OEE-style availability per block over the window
  const avail: Record<string, [number, number]> = {};
  for (const r of rows) for (const [k, v] of Object.entries(r.run)) { const x = (avail[k] ??= [0, 0]); x[0] += v[0]; x[1] += v[1]; }
  const availList = Object.entries(avail).map(([k, [c, a]]) => [k, c ? a / c : 0] as const).sort((a, b) => a[1] - b[1]);

  return (
    <div className="p-3 flex flex-col gap-3 overflow-auto h-full">
      <div className="flex gap-2 text-xs">
        {[[90, "15 min"], [360, "1 h"], [1440, "4 h"]].map(([v, l]) => (
          <button key={v} onClick={() => setN(v as number)} className={`px-2 py-0.5 rounded border ${n === v ? "border-primary" : "border-surface-a30"}`}>{l}</button>
        ))}
        <span className="ml-auto text-surface-a50">{rows.length} samples · waves {rows[0].w}–{rows[rows.length - 1].w}</span>
      </div>
      <Chart title="Power produced vs needed (/s)" series={[{ v: rows.map((r) => r.p[0]), c: "#4cd17a" }, { v: rows.map((r) => r.p[1]), c: "#ff5c5c" }]} />
      <Chart title="Battery charge %" series={[{ v: rows.map((r) => (r.p[3] ? (r.p[2] / r.p[3]) * 100 : 0)), c: "#7aa7ff" }]} max={100} />
      <Chart title="Production buildings running %" series={[{ v: run, c: "#ffd37f" }]} max={100} />
      <div>
        <select value={item} onChange={(e) => setItem(e.target.value)} className="bg-surface-a20 rounded text-sm px-1 mb-1">
          {items.map((i) => <option key={i}>{i}</option>)}
        </select>
        <Chart title={`Core ${item}`} series={[{ v: rows.map((r) => r.core[item] ?? 0), c: "#e6e6e6" }]} />
      </div>
      <Chart title="Units (green) / enemies (red)" series={[{ v: rows.map((r) => r.u), c: "#4cd17a" }, { v: rows.map((r) => r.e), c: "#ff5c5c" }]} />
      <div>
        <div className="text-xs uppercase text-surface-a50 mb-1">Availability over window (time running / time existing)</div>
        <table className="w-full text-sm">
          <tbody>
            {availList.map(([k, a]) => (
              <tr key={k}>
                <td>{k}</td>
                <td className="w-1/2"><div className="h-2 rounded bg-surface-a30 overflow-hidden"><div className="h-full" style={{ width: `${a * 100}%`, background: a < 0.5 ? "#ff5c5c" : a < 0.85 ? "#ffb340" : "#4cd17a" }} /></div></td>
                <td className="text-right w-12">{Math.round(a * 100)}%</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Chart({ title, series, max }: { title: string; series: { v: number[]; c: string }[]; max?: number }) {
  const W = 600, H = 90;
  const hi = max ?? Math.max(1, ...series.flatMap((s) => s.v));
  const last = series.map((s) => s.v[s.v.length - 1]);
  return (
    <div>
      <div className="text-xs uppercase text-surface-a50 flex">{title}<span className="ml-auto normal-case">{last.map((v, i) => <b key={i} style={{ color: series[i].c }} className="ml-2">{Math.round(v)}</b>)}</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-24 bg-surface-a10 rounded" preserveAspectRatio="none">
        {series.map((s, i) => (
          <polyline key={i} fill="none" stroke={s.c} strokeWidth={1.5} vectorEffect="non-scaling-stroke"
            points={s.v.map((v, j) => `${(j / (s.v.length - 1)) * W},${H - (v / hi) * (H - 4) - 2}`).join(" ")} />
        ))}
      </svg>
    </div>
  );
}
