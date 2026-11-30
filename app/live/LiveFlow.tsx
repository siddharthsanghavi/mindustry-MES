/* eslint-disable react-hooks/exhaustive-deps */
"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  ReactFlow,
  Controls,
  MiniMap,
  Node,
  Edge,
  applyNodeChanges,
  Handle,
  Position,
  useReactFlow,
  MarkerType,
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
} from "@xyflow/react";
import type { NodeChange, NodeProps, EdgeProps } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import "../visualize/boxline/reactflow.css";
import { layoutBoxlineGraph } from "../visualize/boxline/graphLayout";
import SpriteImage from "@/components/SpriteImage";
import { getBuilding } from "@/utils";
import { SettingsContext } from "@/context/SettingsContext";
import { LiveGraphEdge, LiveGraphNode, NodeStatus } from "@/utils/live";

/** Live statuses flow through context so status updates don't re-run layout. */
export const LiveStatusContext = createContext<{
  statuses: Record<string, NodeStatus>;
  edgeRates: Record<string, { products: number; state: LiveGraphEdge["state"] }>;
}>({ statuses: {}, edgeRates: {} });

const COLORS = {
  active: "#4cd17a",
  noInput: "#ff5c5c",
  noOutput: "#ffb340",
  noPower: "#7aa7ff",
  disabled: "#666",
};

export function statusColor(s?: NodeStatus) {
  if (!s || !s.count) return "var(--foreground)";
  const bad = (s.count - s.active) / s.count;
  if (bad < 0.1) return COLORS.active;
  const worst = (["noInput", "noOutput", "noPower", "disabled"] as const).reduce((a, k) => (s[k] > s[a] ? k : a), "noInput" as "noInput" | "noOutput" | "noPower" | "disabled");
  return COLORS[worst];
}

/** Andon level: "fast" flash when half or more of the buildings have a problem, "slow" pulse for 10–50%. */
export function andonLevel(s?: NodeStatus): "fast" | "slow" | null {
  if (!s || !s.count) return null;
  const bad = (s.count - s.active - s.disabled) / s.count;
  if (bad >= 0.5) return "fast";
  if (bad >= 0.1) return "slow";
  return null;
}

const ANDON_CSS = `
@keyframes andon-flash {
  0%, 49% { box-shadow: 0 0 14px 3px var(--andon); background: color-mix(in srgb, var(--andon) 28%, transparent); }
  50%, 100% { box-shadow: 0 0 2px 0 var(--andon); }
}
.andon-fast { animation: andon-flash 0.7s steps(1, end) infinite; }
.andon-slow { animation: andon-flash 1.6s ease-in-out infinite alternate; }
@media (prefers-reduced-motion: reduce) {
  .andon-fast, .andon-slow { animation: none; box-shadow: 0 0 10px var(--andon); }
}`;

export const edgeKey = (e: { source: string; target: string; productName: string }) => `${e.source}|${e.target}|${e.productName}`;

type FlowNode = Node<{ live: LiveGraphNode | null; label: string; direction: string }>;
type FlowEdge = Edge<{ item: LiveGraphEdge; width: number; height: number }>;

export default function LiveFlow({
  nodes,
  edges,
  direction,
  specialNodeLabels,
  onSelect,
}: {
  nodes: LiveGraphNode[];
  edges: LiveGraphEdge[];
  direction: string;
  specialNodeLabels: string[];
  onSelect?: (id: string | null) => void;
}) {
  const [graphNodes, setGraphNodes] = useState<FlowNode[]>([]);
  const [graphEdges, setGraphEdges] = useState<FlowEdge[]>([]);
  const { fitView } = useReactFlow();

  const onNodesChange = useCallback(
    (changes: NodeChange[]) => setGraphNodes((n) => applyNodeChanges(changes, n) as FlowNode[]),
    []
  );

  useEffect(() => {
    const layout = layoutBoxlineGraph(
      nodes.map((n) => ({ id: n.id, data: { ...n } })),
      edges.map((e) => ({ source: e.source, target: e.target, data: { ...e } })),
      direction,
      specialNodeLabels.filter((l) => edges.some((e) => e.source === l || e.target === l))
    );
    const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
    setGraphNodes(
      layout.nodes.map((n, idx) => ({
        id: n.label ?? "" + idx,
        position: { x: n.x - n.width / 2, y: n.y - n.height / 2 },
        data: { live: byId[n.label ?? ""] ?? null, label: n.label ?? "", direction },
        width: n.width + 40,
        height: n.height,
        type: "live",
      }))
    );
    setGraphEdges(
      layout.edges.map((e) => ({
        id: e.id,
        source: e.source,
        target: e.target,
        data: { item: e.data as unknown as LiveGraphEdge, width: e.width, height: e.height },
        type: "live",
        markerEnd: { type: MarkerType.ArrowClosed, width: 20, height: 20 },
      }))
    );
    setTimeout(() => fitView({ padding: 0.1 }), 50);
  }, [nodes, edges, direction]);

  return (
    <ReactFlow
      minZoom={0.05}
      nodeTypes={{ live: LiveNode }}
      edgeTypes={{ live: LiveEdge }}
      nodes={graphNodes}
      edges={graphEdges}
      onNodesChange={onNodesChange}
      onNodeClick={(_, n) => onSelect?.(n.id)}
      onPaneClick={() => onSelect?.(null)}
      fitView
      style={{ color: "var(--foreground)" }}
    >
      <style>{ANDON_CSS}</style>
      <Controls />
      <MiniMap pannable zoomable nodeColor={() => "#888"} style={{ background: "var(--color-surface-a10)" }} />
    </ReactFlow>
  );
}

function LiveNode({ id, data }: NodeProps<FlowNode>) {
  const [settings] = useContext(SettingsContext).settingsState;
  const { statuses } = useContext(LiveStatusContext);
  const s = statuses[id];
  const tgt = data.direction === "TB" ? Position.Top : Position.Left;
  const src = data.direction === "TB" ? Position.Bottom : Position.Right;

  if (!data.live) {
    return (
      <>
        <Handle type="target" position={tgt} />
        <div className="w-full h-full flex justify-center items-center border border-foreground rounded-md font-semibold">
          {data.label === "core" ? "Core" : data.label}
        </div>
        <Handle type="source" position={src} />
      </>
    );
  }
  const building = getBuilding(data.live.buildingName, settings.mode);
  const color = statusColor(s);
  const andon = andonLevel(s);
  const pct = (k: keyof typeof COLORS) => (s && s.count ? (s[k] / s.count) * 100 : 0);
  return (
    <>
      <Handle type="target" position={tgt} />
      <div
        className={`w-full h-full flex flex-col justify-center rounded-md bg-surface-a10 px-1.5 ${andon ? `andon-${andon}` : ""}`}
        style={{
          border: `2px solid ${color}`,
          boxShadow: andon || color === COLORS.active ? undefined : `0 0 10px ${color}`,
          ["--andon" as string]: color,
        }}
        title={s ? `${s.active} active · ${s.noInput} starved · ${s.noOutput} backed up · ${s.noPower} no power · ${s.disabled} disabled · eff ${Math.round(s.avgEff * 100)}%` : ""}
      >
        <div className="flex items-center gap-1.5 whitespace-nowrap">
          <SpriteImage row={data.live.image.row} col={data.live.image.col} size={24} />
          <span>:</span>
          <SpriteImage row={building.getImage().row} col={building.getImage().col} size={24} />
          <span>x {data.live.numOfBuildings}</span>
          {s && <span className="text-xs opacity-70">{Math.round(s.avgEff * 100)}%</span>}
        </div>
        <div className="flex h-1.5 mt-1 rounded overflow-hidden bg-surface-a30">
          {(Object.keys(COLORS) as (keyof typeof COLORS)[]).map((k) => (
            <i key={k} style={{ width: pct(k) + "%", background: COLORS[k] }} />
          ))}
        </div>
      </div>
      <Handle type="source" position={src} />
    </>
  );
}

function LiveEdge({ data, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd }: EdgeProps<FlowEdge>) {
  const { edgeRates } = useContext(LiveStatusContext);
  const [path, lx, ly] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition });
  if (!data) return null;
  const live = edgeRates[edgeKey(data.item)] ?? { products: data.item.products, state: data.item.state };
  const stroke = live.state === "short" ? "#ff5c5c" : live.state === "core" ? "#ffb340" : "var(--color-surface-a50)";
  return (
    <>
      <BaseEdge path={path} markerEnd={markerEnd} style={{ stroke, strokeWidth: live.state === "short" ? 2.5 : 1.5, strokeDasharray: live.state === "core" ? "6 4" : data.item.optional ? "2 3" : undefined }} />
      <EdgeLabelRenderer>
        <div
          className="absolute flex items-center gap-1 whitespace-nowrap text-xs bg-background/80 rounded px-1"
          style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)`, color: live.state === "short" ? "#ff5c5c" : undefined }}
        >
          <SpriteImage row={data.item.image.row} col={data.item.image.col} size={20} />
          <span>{live.products.toFixed(2)}/s{data.item.optional ? " boost" : ""}</span>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
