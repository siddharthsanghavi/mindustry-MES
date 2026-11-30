/* eslint-disable react-hooks/exhaustive-deps */
"use client";

import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { ReactFlowProvider } from "@xyflow/react";
import { SettingsContext } from "@/context/SettingsContext";
import { getDefaultGameSettings } from "@/utils";
import { analyzeLive, buildLiveGraph, LiveRaw } from "@/utils/live";
import LiveMap from "./LiveMap";
import LiveTrends from "./LiveTrends";
import LiveTable from "./LiveTable";
import LiveFlow, { edgeKey, LiveStatusContext, statusColor } from "./LiveFlow";

type Resp = { ok: true; age: number; raw: LiveRaw } | { ok: false; error: string };

export default function LivePage() {
  const [settings, setSettings] = useContext(SettingsContext).settingsState;
  const [resp, setResp] = useState<Resp | null>(null);
  const [online, setOnline] = useState(true);
  const [direction, setDirection] = useState("LR");
  const [tab, setTab] = useState<"flow" | "map" | "table" | "trends">("flow");
  const [selected, setSelected] = useState<string | null>(null);
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab");
    if (t === "map" || t === "trends" || t === "flow" || t === "table") setTab(t);
  }, []);
  const history = useRef<{ t: number; items: Record<string, number> }[]>([]);

  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r: Resp = await (await fetch("/api/live", { cache: "no-store" })).json();
        if (stop) return;
        setOnline(true);
        setResp(r);
        if (r.ok && !r.raw.paused) {
          const h = history.current;
          if (!h.length || h[h.length - 1].t !== r.raw.time) h.push({ t: r.raw.time, items: r.raw.core.items });
          while (h.length > 120) h.shift();
        }
      } catch {
        if (!stop) setOnline(false);
      }
    };
    tick();
    const id = setInterval(tick, 1500);
    return () => { stop = true; clearInterval(id); };
  }, []);

  const raw = resp?.ok ? resp.raw : null;

  // Follow the planet the game is on
  useEffect(() => {
    const planet = raw?.planet?.toLowerCase();
    if (planet && (planet === "serpulo" || planet === "erekir") && settings.mode.toLowerCase() !== planet)
      setSettings((p) => ({ ...p, mode: planet, gameSettings: getDefaultGameSettings(planet) }));
  }, [raw?.planet]);

  const graph = useMemo(() => (raw ? buildLiveGraph(raw, settings.mode) : null), [raw, settings.mode]);

  // Only re-layout when the set of nodes/edges changes, not every tick
  const topoKey = graph ? graph.nodes.map((n) => n.id + n.numOfBuildings).join(",") + "#" + graph.edges.map(edgeKey).join(",") : "";
  const stable = useMemo(() => graph, [topoKey]);

  const rates = useMemo(() => {
    const h = history.current;
    if (h.length < 2) return {} as Record<string, number>;
    const last = h[h.length - 1];
    const first = h.find((x) => last.t - x.t <= 60000) ?? h[0];
    const dt = (last.t - first.t) / 60000;
    if (dt < 5 / 60) return {};
    const out: Record<string, number> = {};
    for (const k of new Set([...Object.keys(last.items), ...Object.keys(first.items)]))
      out[k] = ((last.items[k] ?? 0) - (first.items[k] ?? 0)) / dt;
    return out;
  }, [raw]);

  const issues = useMemo(() => (raw && graph ? analyzeLive(raw, graph.balance, rates, settings.mode) : []), [raw, graph, rates, settings.mode]);
  const ctx = useMemo(
    () => ({
      statuses: graph?.statuses ?? {},
      edgeRates: Object.fromEntries((graph?.edges ?? []).map((e) => [edgeKey(e), { products: e.products, state: e.state }])),
    }),
    [graph]
  );

  const power = raw?.power.filter((g) => g.neededPerSec > 0 || g.producedPerSec > 0) ?? [];
  const prod = power.reduce((s, g) => s + g.producedPerSec, 0);
  const need = power.reduce((s, g) => s + g.neededPerSec, 0);
  const sel = selected && graph ? graph.statuses[selected] : null;
  const selProblems = sel && raw ? raw.problems.filter((p) => p.block === sel.building) : [];

  const liveBadge = !online ? (
    <span className="text-red-400">● app offline</span>
  ) : !resp?.ok ? (
    <span className="text-surface-a50">● no game data</span>
  ) : raw?.paused ? (
    <span className="text-surface-a50">⏸ paused</span>
  ) : resp.age > 5 ? (
    <span className="text-red-400">● stale {resp.age.toFixed(0)}s</span>
  ) : (
    <span className="text-green-400">● live</span>
  );

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-4 bg-surface-a10 rounded-md p-2">
        <span className="font-semibold">{raw ? `${raw.sector ?? raw.map} · ${raw.planet ?? ""} · wave ${raw.wave}` : "Live factory"}</span>
        {liveBadge}
        {raw && (
          <>
            <span>Power <b className={prod < need ? "text-red-400" : "text-green-400"}>{prod.toFixed(0)}</b> / {need.toFixed(0)} /s</span>
            {raw.waves && <span>Next wave <b>{raw.waves.timer ? `${Math.floor(raw.waves.countdownSec / 60)}:${String(Math.floor(raw.waves.countdownSec % 60)).padStart(2, "0")}` : "manual"}</b></span>}
            {raw.enemies && <span>Enemies <b className={raw.enemies.count ? "text-red-400" : ""}>{raw.enemies.count}</b>{raw.enemies.nearest ? ` (nearest ${raw.enemies.nearest.dist} tiles)` : ""}</span>}
            {raw.units && <span>Units <b>{raw.units.list.length}</b></span>}
            <span>Issues <b className={issues.length ? "text-red-400" : "text-green-400"}>{issues.length}</b></span>
          </>
        )}
        <div className="ml-auto flex gap-2 text-sm">
          {(["flow", "map", "table", "trends"] as const).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={`px-2 py-0.5 rounded border capitalize ${tab === t ? "border-primary bg-surface-a20" : "border-surface-a30"}`}>{t}</button>
          ))}
          <span className="w-2" />
          {tab === "flow" && ["LR", "TB"].map((d) => (
            <button key={d} onClick={() => setDirection(d)} className={`px-2 py-0.5 rounded border ${direction === d ? "border-primary" : "border-surface-a30"}`}>
              {d === "LR" ? "Left → right" : "Top ↓ bottom"}
            </button>
          ))}
        </div>
      </div>

      {resp && !resp.ok && <div className="p-6 text-center text-surface-a50">{resp.error}</div>}

      {stable && (
        <div className="flex flex-col lg:flex-row gap-2">
          <div className="w-full lg:flex-1 min-w-0 h-[75vh] min-h-[420px] shrink-0 border border-surface-a30 rounded-md relative overflow-hidden">
            {tab === "flow" && (
              <LiveStatusContext.Provider value={ctx}>
                <ReactFlowProvider>
                  <LiveFlow nodes={stable.nodes} edges={stable.edges} direction={direction} specialNodeLabels={stable.specialNodeLabels} onSelect={setSelected} />
                </ReactFlowProvider>
              </LiveStatusContext.Provider>
            )}
            {tab === "map" && raw && <LiveMap raw={raw} highlight={selected} />}
            {tab === "table" && raw && graph && <LiveTable raw={raw} balance={graph.balance} onPick={(b) => { setSelected(b); setTab("map"); }} />}
            {tab === "trends" && raw?.historyKey && <LiveTrends historyKey={raw.historyKey} />}
          </div>
          <aside className="lg:w-96 flex flex-col gap-2 max-h-[75vh] overflow-auto">
            <div className="text-xs flex flex-wrap gap-3 bg-surface-a10 rounded-md p-2">
              {[["#4cd17a", "running"], ["#ff5c5c", "starved / short supply"], ["#ffb340", "backed up / from core"], ["#7aa7ff", "no power"]].map(([c, l]) => (
                <span key={l} className="flex items-center gap-1"><i className="inline-block w-3 h-3 rounded-sm" style={{ background: c }} />{l}</span>
              ))}
            </div>
            {sel && (
              <div className="bg-surface-a10 rounded-md p-2 text-sm" style={{ borderLeft: `4px solid ${statusColor(sel)}` }}>
                <div className="font-semibold">{selected}</div>
                <div>{sel.active} active · {sel.noInput} starved · {sel.noOutput} backed up · {sel.noPower} no power · eff {Math.round(sel.avgEff * 100)}%</div>
                {selProblems.length > 0 && (
                  <div className="mt-1 text-xs text-surface-a50">
                    Problem tiles: {selProblems.slice(0, 20).map((p) => `(${p.x},${p.y})`).join(" ")}
                  </div>
                )}
              </div>
            )}
            <div className="bg-surface-a10 rounded-md p-2">
              <div className="text-xs uppercase text-surface-a50 mb-1">Bottlenecks & issues</div>
              {issues.length === 0 && <div className="text-sm text-surface-a50">No bottlenecks detected.</div>}
              {issues.map((i, k) => (
                <div key={k} className="mb-2 pl-2 text-sm" style={{ borderLeft: `3px solid ${i.sev === 3 ? "#ff5c5c" : i.sev === 2 ? "#ffb340" : "#888"}` }}>
                  <div className="font-semibold">{i.title}</div>
                  <div className="text-surface-a50">{i.detail}{i.where ? ` (at ${i.where[0]}, ${i.where[1]})` : ""}</div>
                </div>
              ))}
            </div>
            {raw?.units && <UnitsPanel raw={raw} />}
            {raw && (
              <div className="bg-surface-a10 rounded-md p-2 text-sm">
                <div className="text-xs uppercase text-surface-a50 mb-1">Core stock</div>
                <table className="w-full">
                  <tbody>
                    {Object.entries(raw.core.items).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                      <tr key={k}>
                        <td>{k}</td>
                        <td className="text-right">{v}</td>
                        <td className={`text-right ${(rates[k] ?? 0) < 0 ? "text-red-400" : (rates[k] ?? 0) > 0 ? "text-green-400" : "text-surface-a50"}`}>
                          {rates[k] === undefined ? "…" : `${rates[k] > 0 ? "+" : ""}${rates[k].toFixed(0)}/min`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
}

function UnitsPanel({ raw }: { raw: LiveRaw }) {
  const [filter, setFilter] = useState<"all" | "damaged" | "idle">("all");
  const list = (raw.units?.list ?? [])
    .filter((u) => filter === "all" || (filter === "damaged" ? u.hp < 0.5 : !u.moving && u.ctrl !== "player"))
    .sort((a, b) => a.hp - b.hp);
  return (
    <div className="bg-surface-a10 rounded-md p-2 text-sm">
      <div className="flex items-center mb-1">
        <span className="text-xs uppercase text-surface-a50">Units</span>
        <div className="ml-auto flex gap-1 text-xs">
          {(["all", "damaged", "idle"] as const).map((f) => (
            <button key={f} onClick={() => setFilter(f)} className={`px-1.5 rounded border ${filter === f ? "border-primary" : "border-surface-a30"}`}>{f}</button>
          ))}
        </div>
      </div>
      <table className="w-full mb-2">
        <thead><tr className="text-surface-a50 text-xs"><th className="text-left">Type</th><th className="text-right">#</th><th className="text-right">Damaged</th><th className="text-right">Idle</th><th className="text-right">Carrying</th></tr></thead>
        <tbody>
          {(raw.units?.types ?? []).sort((a, b) => b.count - a.count).map((t) => (
            <tr key={t.type}><td>{t.type}</td><td className="text-right">{t.count}{t.cap && t.cap > 0 ? <span className="text-surface-a50">/{t.cap}</span> : null}</td>
              <td className={`text-right ${t.damaged ? "text-red-400" : "text-surface-a50"}`}>{t.damaged}</td><td className="text-right text-surface-a50">{t.idle}</td><td className="text-right text-surface-a50">{t.carrying}</td></tr>
          ))}
        </tbody>
      </table>
      <div className="max-h-56 overflow-auto">
        <table className="w-full text-xs">
          <thead><tr className="text-surface-a50"><th className="text-left">Unit</th><th className="text-right">X,Y</th><th className="text-right">HP</th><th className="text-left pl-2">Control</th><th className="text-left">Cargo</th></tr></thead>
          <tbody>
            {list.slice(0, 200).map((u) => (
              <tr key={u.id}>
                <td>{u.type} <span className="text-surface-a50">#{u.id}</span></td>
                <td className="text-right">{u.x},{u.y}</td>
                <td className={`text-right ${u.hp < 0.3 ? "text-red-400" : u.hp < 0.7 ? "text-amber-400" : "text-green-400"}`}>{Math.round(u.hp * 100)}%</td>
                <td className="pl-2">{u.ctrl}{u.cmd ? `: ${u.cmd}` : ""}{u.moving ? "" : " · idle"}</td>
                <td className="text-surface-a50">{u.item ? `${u.item} ${u.amt}` : u.payload ? `${u.payload} payload` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {raw.enemies && raw.enemies.count > 0 && (
        <div className="mt-2 text-xs"><span className="text-red-400 font-semibold">Enemies:</span> {raw.enemies.types.map((t) => `${t.type} x${t.count}`).join(", ")}</div>
      )}
    </div>
  );
}
