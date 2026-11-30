import { getData, getItem, getRecipe } from "@/utils";

export type LiveBlock = {
  name: string;
  count: number;
  active: number;
  noInput: number;
  noOutput: number;
  noPower: number;
  disabled: number;
  avgEff: number;
  drillItems?: Record<string, number>;
  pumpLiquids?: Record<string, number>;
  drillRates?: Record<string, number>; // actual items/s from the game
  pumpRates?: Record<string, number>; // actual liquid/s from the game
  meta?: {
    category?: string;
    liquidsIn?: { liquid: string; perSec: number }[];
    inputs?: { item: string; amount: number }[];
    outputs?: { item?: string; liquid?: string; amount?: number; perSec?: number }[];
    craftTimeSec?: number | null;
    itemDurationSec?: number | null;
  };
};

export type LiveGrid = {
  id: number;
  producedPerSec: number;
  neededPerSec: number;
  balancePerSec: number;
  satisfaction: number;
  batteryStored: number;
  batteryCapacity: number;
  size: number;
  x: number;
  y: number;
};

export type LiveRaw = {
  time: number;
  paused: boolean;
  map: string;
  sector: string | null;
  planet: string | null;
  wave: number;
  core: { block: string | null; capacity: number; items: Record<string, number> };
  blocks: LiveBlock[];
  power: LiveGrid[];
  problems: {
    block: string;
    x: number;
    y: number;
    status: string;
    eff: number;
    items?: Record<string, number>;
  }[];
  storage?: LiveStorage[];
  units?: { list: LiveUnit[]; types: LiveUnitType[] };
  enemies?: LiveEnemies;
  waves?: LiveWaves;
  world?: { width: number; height: number; mapVersion: number };
  historyKey?: string;
};

export type LiveStorage = {
  block: string;
  x: number;
  y: number;
  kind: "item" | "liquid";
  cap: number;
  linked?: boolean;
  items?: Record<string, number>;
  total?: number;
  liquid?: string | null;
  amount?: number;
};

/** 0..1 fill. Item stores fill per item type, so the fullest item decides when it blocks. */
export function storageFill(s: LiveStorage): number {
  if (!s.cap) return 0;
  if (s.kind === "liquid") return Math.min(1, (s.amount ?? 0) / s.cap);
  const vals = Object.values(s.items ?? {});
  return vals.length ? Math.min(1, Math.max(...vals) / s.cap) : 0;
}

export type LiveUnit = {
  id: number; type: string; x: number; y: number; hp: number; ctrl: string; moving: boolean;
  cmd?: string; item?: string; amt?: number; ammo?: number; shield?: number; payload?: number;
};
export type LiveUnitType = { type: string; count: number; damaged: number; idle: number; carrying: number; cap: number | null };
export type LiveEnemies = { list?: [number, number, string][]; count: number; types: { type: string; count: number }[]; nearest: { type: string; x: number; y: number; dist: number; hp: number } | null };
export type LiveWaves = { wave: number; countdownSec: number; timer: boolean; enemiesAlive: number; core: { x: number; y: number; hp: number } | null };

export type NodeStatus = {
  building: string;
  count: number;
  active: number;
  noInput: number;
  noOutput: number;
  noPower: number;
  disabled: number;
  avgEff: number;
};

export type LiveGraphNode = {
  id: string;
  productName: string;
  buildingName: string;
  numOfBuildings: number;
  image: { row: number; col: number };
};

export type LiveGraphEdge = {
  source: string;
  target: string;
  productName: string;
  products: number;
  image: { row: number; col: number };
  state: "ok" | "short" | "core";
  optional?: boolean;
};

export type ItemBalance = {
  item: string;
  made: number;
  demand: number;
  boostDemand: number;
  producers: string[];
  consumers: string[];
};

const fraction = (v: number | string) =>
  typeof v === "number" ? v : Number(v.split("/")[0]) / Number(v.split("/")[1]);

/** Build a production-flow graph from what is actually built in the game. */
export function buildLiveGraph(raw: LiveRaw, mode: string) {
  const data = getData(mode);
  const nodes: LiveGraphNode[] = [];
  const statuses: Record<string, NodeStatus> = {};
  if (!data) return { nodes, edges: [] as LiveGraphEdge[], statuses, balance: [] as ItemBalance[], specialNodeLabels: ["core"] };

  type Flow = { node: string; rate: number; optional?: boolean };
  const made: Record<string, Flow[]> = {};
  const used: Record<string, Flow[]> = {};
  const add = (m: Record<string, Flow[]>, item: string, f: Flow) => (m[item] ??= []).push(f);

  for (const b of raw.blocks) {
    if (/factory|reconstructor|assembler/.test(b.name)) continue; // units aren't items
    // every recipe this building can run
    const recipes = data.recipes
      .map((r) => ({ r, bd: r.buildings.find((x) => x.id === b.name) }))
      .filter((x) => x.bd);
    const liq = b.meta?.liquidsIn ?? [];
    if (!recipes.length) {
      // Not in the calculator's recipe data (generators, turrets, etc.): still a liquid consumer
      const fuel = b.meta?.itemDurationSec ? (b.meta.inputs ?? []) : [];
      if ((!liq.length && !fuel.length) || /turret/.test(b.meta?.category ?? "")) continue;
      const first = liq[0]?.liquid ?? fuel[0].item;
      const id = b.name;
      nodes.push({ id, productName: first, buildingName: b.name, numOfBuildings: b.count, image: getItem(first, mode).getImage() });
      statuses[id] = { building: b.name, count: b.count, active: b.active, noInput: b.noInput, noOutput: b.noOutput, noPower: b.noPower, disabled: b.disabled, avgEff: b.avgEff };
      for (const l of liq) add(used, l.liquid, { node: id, rate: l.perSec * b.count });
      for (const f of fuel) add(used, f.item, { node: id, rate: (f.amount / b.meta!.itemDurationSec!) * b.count });
      continue;
    }
    // liquids the game says this block consumes that the recipe data doesn't list (e.g. drill water boost)
    const recipeInputs = new Set(recipes.flatMap((x) => (x.bd!.input ?? []).map((i) => i.id)));
    const extraLiquids = b.meta?.craftTimeSec ? [] : liq.filter((l) => !recipeInputs.has(l.liquid));

    const status: NodeStatus = {
      building: b.name,
      count: b.count,
      active: b.active,
      noInput: b.noInput,
      noOutput: b.noOutput,
      noPower: b.noPower,
      disabled: b.disabled,
      avgEff: b.avgEff,
    };

    // Drills/pumps: split by what they're actually mining
    const mined = b.drillItems ?? b.pumpLiquids;
    if (mined) {
      for (const [item, n] of Object.entries(mined)) {
        const rec = recipes.find((x) => x.r.id === item);
        if (!rec) continue;
        const id = `${b.name} ${item}`;
        const out = rec.bd!.output.find((o) => o.id === item);
        nodes.push({ id, productName: item, buildingName: b.name, numOfBuildings: n, image: getRecipe(item, mode).getImage() });
        statuses[id] = { ...status, count: n };
        const actual = b.drillRates?.[item] ?? b.pumpRates?.[item];
        add(made, item, { node: id, rate: actual ?? fraction(out?.perSec ?? 0) * n * b.avgEff });
        for (const l of extraLiquids) add(used, l.liquid, { node: id, rate: l.perSec * n, optional: true });
      }
      continue;
    }

    // Crafters: a building with one recipe gets one node
    const { r, bd } = recipes[0];
    const outputs = bd!.output;
    const id = outputs.length > 1 ? b.name : `${b.name} ${r.id}`;
    nodes.push({ id, productName: r.id, buildingName: b.name, numOfBuildings: b.count, image: getRecipe(r.id, mode).getImage() });
    statuses[id] = status;
    // Prefer the game's own numbers (amount / craftTime) over the calculator's data when the mod sent them
    const ct = b.meta?.craftTimeSec;
    const gameOut = ct ? (b.meta?.outputs ?? []).map((o) => ({ id: (o.item ?? o.liquid)!, perSec: o.item ? (o.amount ?? 0) / ct : o.perSec ?? 0 })) : [];
    const gameIn = ct ? [...(b.meta?.inputs ?? []).map((i) => ({ id: i.item, perSec: i.amount / ct })), ...(b.meta?.liquidsIn ?? []).map((l) => ({ id: l.liquid, perSec: l.perSec }))] : [];
    const outs = gameOut.length ? gameOut : outputs.map((o) => ({ id: o.id, perSec: fraction(o.perSec) }));
    const ins = gameIn.length ? gameIn : (bd!.input ?? []).map((i) => ({ id: i.id, perSec: fraction(i.perSec) }));
    for (const o of outs) add(made, o.id, { node: id, rate: o.perSec * b.count * b.avgEff });
    for (const i of ins) add(used, i.id, { node: id, rate: i.perSec * b.count });
    for (const l of extraLiquids) add(used, l.liquid, { node: id, rate: l.perSec * b.count, optional: true });
  }

  const edges: LiveGraphEdge[] = [];
  const balance: ItemBalance[] = [];
  const items = new Set([...Object.keys(made), ...Object.keys(used)]);
  for (const item of items) {
    const P = made[item] ?? [];
    const C = used[item] ?? [];
    const totalMade = P.reduce((s, f) => s + f.rate, 0);
    const totalDemand = C.reduce((s, f) => s + f.rate, 0);
    const image = getItem(item, mode).getImage();
    // only solid items can be stored in or pulled from the core; liquids/heat/power cannot
    const coreable = getItem(item, mode).getCategory() === "item";
    const boostDemand = C.filter((c) => c.optional).reduce((s, f) => s + f.rate, 0);
    balance.push({ item, made: totalMade, demand: totalDemand, boostDemand, producers: P.map((p) => p.node), consumers: C.map((c) => c.node) });
    const short = totalDemand > 0 && totalMade < totalDemand * 0.95;

    if (P.length === 0) {
      // fed from core storage
      if (coreable) for (const c of C) edges.push({ source: "core", target: c.node, productName: item, products: c.rate, image, state: "core", optional: c.optional });
      continue;
    }
    for (const p of P) {
      if (totalDemand > 0) {
        for (const c of C) {
          const share = totalMade > 0 ? p.rate / totalMade : 1 / P.length;
          edges.push({
            source: p.node,
            target: c.node,
            productName: item,
            products: Math.min(totalMade, totalDemand) * (c.rate / totalDemand) * share,
            image,
            state: short ? "short" : "ok",
            optional: c.optional,
          });
        }
      }
      const surplus = Math.max(0, totalMade - totalDemand);
      if (coreable && surplus > 0.001 && totalMade > 0)
        edges.push({ source: p.node, target: "core", productName: item, products: surplus * (p.rate / totalMade), image, state: "ok" });
    }
  }
  balance.sort((a, b) => a.made - a.demand - (b.made - b.demand));
  return { nodes, edges, statuses, balance, specialNodeLabels: ["core"] };
}

export type Issue = { sev: 1 | 2 | 3; title: string; detail: string; where?: [number, number] };

const fmt = (n: number) => (n >= 10 ? n.toFixed(0) : n.toFixed(2));

/**
 * Works out why a block is starved: which of its inputs is missing, and what is
 * wrong with that input's supply (nothing makes it, core is empty, producers are
 * short / starved / backed up / unpowered, or enough is made but not delivered).
 */
export function explainStarved(b: LiveBlock, raw: LiveRaw, balance: ItemBalance[], mode: string): string {
  // Inputs: prefer the game's own numbers from the mod, fall back to recipe data.
  let inputs: { id: string; perCraft?: number }[] = [
    ...(b.meta?.inputs ?? []).map((i) => ({ id: i.item, perCraft: i.amount })),
    ...(b.meta?.liquidsIn ?? []).map((l) => ({ id: l.liquid })),
  ];
  if (!inputs.length) {
    const rec = getData(mode)?.recipes.flatMap((r) => r.buildings).find((x) => x.id === b.name);
    inputs = (rec?.input ?? []).map((i) => ({ id: i.id }));
  }
  if (!inputs.length) return "Not getting enough input.";

  // Which item inputs the starved buildings are actually missing (from their held items).
  const starved = raw.problems.filter((p) => p.block === b.name && p.status === "noInput");
  const missingCount = (id: string, perCraft: number) =>
    starved.filter((p) => (p.items?.[id] ?? 0) < perCraft).length;
  const ranked = inputs
    .map((i) => ({ ...i, missing: i.perCraft !== undefined && starved.length ? missingCount(i.id, i.perCraft) : undefined }))
    .sort((a, c) => (c.missing ?? -1) - (a.missing ?? -1));
  const known = ranked.filter((i) => i.missing !== undefined);
  // If we can tell which inputs are missing, only explain those.
  const suspects = known.some((i) => i.missing! > 0)
    ? ranked.filter((i) => i.missing === undefined || i.missing > 0)
    : ranked;

  const reasons = suspects.map((i) => {
    const who = i.missing !== undefined && starved.length ? ` (${i.missing}/${starved.length} starved ones are out of it)` : "";
    const bal = balance.find((x) => x.item === i.id);
    if (!bal || bal.producers.length === 0) {
      const stock = raw.core.items[i.id] ?? 0;
      return stock <= 0
        ? `${i.id}${who}: nothing on the map makes it and the core has none. Build ${i.id} production.`
        : `${i.id}${who}: comes straight from the core (${stock} in stock), so the core-to-building route is the limit (unloader, belt or pipe throughput).`;
    }
    const pct = bal.demand > 0 ? Math.round((bal.made / bal.demand) * 100) : 100;
    if (bal.made < bal.demand * 0.95) {
      const prodNames = new Set(bal.producers.map((p) => p.split(" ")[0]));
      const prods = raw.blocks.filter((x) => prodNames.has(x.name));
      const sum = (k: "noInput" | "noOutput" | "noPower") => prods.reduce((s, x) => s + x[k], 0);
      const total = prods.reduce((s, x) => s + x.count, 0);
      const names = [...prodNames].join(", ");
      let cause = `add more ${names}`;
      if (total && sum("noPower") / total >= 0.25) cause = `${sum("noPower")}/${total} of its producers (${names}) lack power`;
      else if (total && sum("noInput") / total >= 0.25) cause = `${sum("noInput")}/${total} of its producers (${names}) are starved themselves, so look further upstream`;
      else if (total && sum("noOutput") / total >= 0.25) cause = `${sum("noOutput")}/${total} producers (${names}) are backed up, so it's made but not delivered (check routing)`;
      return `${i.id}${who}: only ${fmt(bal.made)}/s made vs ${fmt(bal.demand)}/s wanted (${pct}%). ${cause[0].toUpperCase() + cause.slice(1)}.`;
    }
    return `${i.id}${who}: enough is made overall (${fmt(bal.made)}/s vs ${fmt(bal.demand)}/s), so it isn't reaching these buildings. Check belt/pipe routing and throughput.`;
  });
  return reasons.join(" ");
}

export function analyzeLive(raw: LiveRaw, balance: ItemBalance[], rates: Record<string, number>, mode = "serpulo"): Issue[] {
  const issues: Issue[] = [];
  for (const g of raw.power) {
    if (g.neededPerSec <= 0 && g.producedPerSec <= 0) continue;
    if (g.satisfaction < 0.99)
      issues.push({ sev: 3, title: `Power grid at ${Math.round(g.satisfaction * 100)}%`, detail: `Making ${g.producedPerSec.toFixed(0)}/s, needs ${g.neededPerSec.toFixed(0)}/s across ${g.size} buildings.`, where: [g.x, g.y] });
    else if (g.balancePerSec < 0 && g.batteryCapacity > 0)
      issues.push({ sev: 2, title: "Grid draining batteries", detail: `${g.balancePerSec.toFixed(0)}/s, about ${(g.batteryStored / -g.balancePerSec / 60).toFixed(1)} min left.`, where: [g.x, g.y] });
  }
  const IGNORE_CATS = new Set(["turret", "units", "effect", "logic", "defense"]);
  for (const b of raw.blocks) {
    if (!b.count || IGNORE_CATS.has(b.meta?.category ?? "") || /container|vault|battery/.test(b.name)) continue;
    if (b.noInput / b.count >= 0.25) issues.push({ sev: b.noInput / b.count >= 0.5 ? 3 : 2, title: `${b.name}: ${b.noInput}/${b.count} starved`, detail: explainStarved(b, raw, balance, mode) });
    if (b.noOutput / b.count >= 0.25) issues.push({ sev: 2, title: `${b.name}: ${b.noOutput}/${b.count} backed up`, detail: "Output has nowhere to go. Downstream belts, consumers or the core are full." });
    if (b.noPower / b.count >= 0.25) issues.push({ sev: 2, title: `${b.name}: ${b.noPower}/${b.count} under-powered`, detail: "Not enough power reaching these." });
  }
  for (const x of balance) {
    if (x.demand > 0 && x.producers.length && x.made < x.demand * 0.95) {
      // producers that are backed up mean the stuff exists but isn't getting delivered
      const prodBlocks = new Set(x.producers.map((p) => p.split(" ")[0]));
      const backed = raw.blocks.filter((b) => prodBlocks.has(b.name)).reduce((a, b) => [a[0] + b.noOutput, a[1] + b.count], [0, 0]);
      if (backed[1] && backed[0] / backed[1] >= 0.25) {
        issues.push({ sev: 2, title: `${x.item} distribution problem`, detail: `Buildings want ${x.demand.toFixed(0)}/s but only ${x.made.toFixed(0)}/s is flowing, while ${backed[0]}/${backed[1]} producers are backed up. Supply exists but isn't reaching consumers: check pipe/belt routing, throughput, or full storage on that network.` });
        continue;
      }
      issues.push({ sev: 2, title: `${x.item} supply short`, detail: `Making ${x.made.toFixed(2)}/s, buildings want ${x.demand.toFixed(2)}/s at full speed (${Math.round((x.made / x.demand) * 100)}%)${x.boostDemand > 0 ? `, of which ${x.boostDemand.toFixed(1)}/s is optional boost` : ""}.` });
    }
  }
  // Units & threats
  const n = raw.enemies?.nearest;
  if (n && n.dist < 40) issues.push({ sev: n.dist < 20 ? 3 : 2, title: `Enemy ${n.type} ${n.dist} tiles from core`, detail: `${raw.enemies!.count} enemies alive.`, where: [n.x, n.y] });
  if (raw.waves?.core && raw.waves.core.hp < 0.9) issues.push({ sev: 3, title: `Core at ${Math.round(raw.waves.core.hp * 100)}% health`, detail: "Your core is taking damage.", where: [raw.waves.core.x, raw.waves.core.y] });
  for (const u of raw.units?.list ?? []) {
    if (u.hp < 0.3 && u.ctrl !== "player") issues.push({ sev: 2, title: `${u.type} #${u.id} at ${Math.round(u.hp * 100)}% HP`, detail: `Controlled by ${u.ctrl}${u.cmd ? ` (${u.cmd})` : ""}. Pull it back for repairs.`, where: [u.x, u.y] });
    if (u.ammo !== undefined && u.ammo < 0.1) issues.push({ sev: 2, title: `${u.type} #${u.id} out of ammo`, detail: "Needs resupply.", where: [u.x, u.y] });
  }
  const cap = raw.core.capacity;
  for (const [item, amt] of Object.entries(raw.core.items)) {
    const r = rates[item];
    if (cap && amt >= cap && (r ?? 0) >= 0) issues.push({ sev: 1, title: `Core full of ${item}`, detail: `${amt}/${cap}. Extra ${item} is wasted.` });
    if (r !== undefined && r < 0 && amt > 0) {
      const mins = amt / -r;
      if (mins < 15) issues.push({ sev: mins < 5 ? 3 : 2, title: `${item} draining from core`, detail: `${r.toFixed(0)}/min, empty in about ${mins.toFixed(1)} min.` });
    }
  }
  const stores = (raw.storage ?? []).filter((s) => !s.linked);
  const full = stores.filter((s) => storageFill(s) >= 0.98);
  if (full.length) {
    const what = [...new Set(full.map((s) => s.kind === "liquid" ? s.liquid : Object.entries(s.items ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0]).filter(Boolean))].join(", ");
    issues.push({ sev: 2, title: `${full.length} storage block${full.length > 1 ? "s" : ""} full`, detail: `Full of ${what || "stock"}. Anything feeding them will back up; add an unloader/consumer or link to the core.`, where: [full[0].x, full[0].y] });
  }
  const emptyTanks = stores.filter((s) => s.kind === "liquid" && (s.amount ?? 0) < 0.01);
  if (emptyTanks.length) issues.push({ sev: 1, title: `${emptyTanks.length} empty tank${emptyTanks.length > 1 ? "s" : ""}`, detail: "No liquid in buffer; anything drawing from it will stall.", where: [emptyTanks[0].x, emptyTanks[0].y] });
  return issues.sort((a, b) => b.sev - a.sev);
}
