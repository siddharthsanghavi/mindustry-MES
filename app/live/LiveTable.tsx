"use client";

import { ItemBalance, LiveRaw, storageFill } from "@/utils/live";

const SEG = [
  ["active", "#4cd17a"],
  ["noInput", "#ff5c5c"],
  ["noOutput", "#ffb340"],
  ["noPower", "#7aa7ff"],
  ["disabled", "#666"],
] as const;
const LABEL: Record<string, string> = { noInput: "starved", noOutput: "backed up", noPower: "no power", logicDisable: "disabled" };
const IGNORE = new Set(["turret", "units", "effect", "logic", "defense"]);

/** Tabular views: per-block status, crafter item balance, problem buildings. */
export default function LiveTable({ raw, balance, onPick }: { raw: LiveRaw; balance: ItemBalance[]; onPick?: (block: string) => void }) {
  const blocks = raw.blocks
    .filter((b) => b.count && !IGNORE.has(b.meta?.category ?? "") && !/container|vault|battery/.test(b.name))
    .sort((a, b) => (b.count - b.active) / b.count - (a.count - a.active) / a.count || b.count - a.count);

  return (
    <div className="h-full overflow-auto p-3 grid gap-4 xl:grid-cols-2 text-sm">
      <section>
        <div className="text-xs uppercase text-surface-a50 mb-1">Production buildings</div>
        <table className="w-full">
          <thead><tr className="text-surface-a50 text-xs"><th className="text-left">Block</th><th className="text-right">#</th><th className="text-right">Eff</th><th className="pl-3 text-left">Status</th></tr></thead>
          <tbody>
            {blocks.map((b) => (
              <tr key={b.name} className="cursor-pointer hover:bg-surface-a20" onClick={() => onPick?.(b.name)}>
                <td className={b.active / b.count < 0.75 ? "text-red-400" : ""}>{b.name}</td>
                <td className="text-right">{b.count}</td>
                <td className="text-right">{Math.round(b.avgEff * 100)}%</td>
                <td className="pl-3 w-2/5">
                  <div className="flex h-2 rounded overflow-hidden bg-surface-a30" title={SEG.map(([k]) => `${LABEL[k] ?? k}: ${b[k]}`).join(" · ")}>
                    {SEG.map(([k, c]) => <i key={k} style={{ width: `${(b[k] / b.count) * 100}%`, background: c }} />)}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section>
        <div className="text-xs uppercase text-surface-a50 mb-1">Item balance (per sec, demand at full speed)</div>
        <table className="w-full">
          <thead><tr className="text-surface-a50 text-xs"><th className="text-left">Item</th><th className="text-right">Made</th><th className="text-right">Demand</th><th className="text-right">Net</th><th className="text-left pl-3">Made by → used by</th></tr></thead>
          <tbody>
            {balance.map((x) => {
              const net = x.made - x.demand;
              return (
                <tr key={x.item}>
                  <td>{x.item}</td>
                  <td className="text-right">{x.made.toFixed(2)}</td>
                  <td className="text-right">{x.demand.toFixed(2)}{x.boostDemand > 0 && <span className="text-surface-a50 text-xs"> ({x.boostDemand.toFixed(0)} boost)</span>}</td>
                  <td className={`text-right ${x.demand > 0 && net < -0.01 ? "text-red-400" : "text-green-400"}`}>{net > 0 ? "+" : ""}{net.toFixed(2)}</td>
                  <td className="pl-3 text-xs text-surface-a50">{(x.producers.join(", ") || "core")} → {x.consumers.join(", ") || "core"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {!!raw.storage?.length && (
        <section className="xl:col-span-2">
          <div className="text-xs uppercase text-surface-a50 mb-1">Storage &amp; tanks ({raw.storage.length})</div>
          <table className="w-full">
            <thead><tr className="text-surface-a50 text-xs"><th className="text-left">Block</th><th className="text-right">X</th><th className="text-right">Y</th><th className="pl-3 text-left">Fill</th><th className="text-left pl-3">Contents</th></tr></thead>
            <tbody>
              {[...raw.storage].sort((a, b) => storageFill(b) - storageFill(a)).map((s, i) => {
                const f = storageFill(s);
                const color = f >= 0.98 ? "#ffb340" : f < 0.05 ? "#ff5c5c" : "#4cd17a";
                return (
                  <tr key={i} className="cursor-pointer hover:bg-surface-a20" onClick={() => onPick?.(s.block)}>
                    <td>{s.block}</td><td className="text-right">{s.x}</td><td className="text-right">{s.y}</td>
                    <td className="pl-3 w-1/4">
                      {s.linked ? <span className="text-xs text-surface-a50">linked to core</span> : (
                        <div className="flex items-center gap-2">
                          <div className="flex-1 h-2 rounded overflow-hidden bg-surface-a30"><i className="block h-full" style={{ width: `${f * 100}%`, background: color }} /></div>
                          <span className="text-xs w-9 text-right">{Math.round(f * 100)}%</span>
                        </div>
                      )}
                    </td>
                    <td className="pl-3 text-xs text-surface-a50">
                      {s.kind === "liquid" ? (s.liquid ? `${s.liquid}: ${Math.round(s.amount ?? 0)}/${s.cap}` : "empty")
                        : s.linked ? "" : Object.entries(s.items ?? {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k}:${v}`).join(" ") || `empty (${s.cap}/item)`}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <section className="xl:col-span-2">
        <div className="text-xs uppercase text-surface-a50 mb-1">Problem buildings ({raw.problems.length})</div>
        <table className="w-full">
          <thead><tr className="text-surface-a50 text-xs"><th className="text-left">Block</th><th className="text-right">X</th><th className="text-right">Y</th><th className="text-left pl-3">Status</th><th className="text-right">Eff</th><th className="text-left pl-3">Holding</th></tr></thead>
          <tbody>
            {raw.problems.slice(0, 300).map((p, i) => (
              <tr key={i}>
                <td>{p.block}</td><td className="text-right">{p.x}</td><td className="text-right">{p.y}</td>
                <td className="pl-3">{LABEL[p.status] ?? p.status}</td>
                <td className="text-right">{Math.round(p.eff * 100)}%</td>
                <td className="pl-3 text-xs text-surface-a50">{p.items ? Object.entries(p.items).map(([k, v]) => `${k}:${v}`).join(" ") : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
