require("plc");
// Mindustry SCADA (live-stats mod)
// In-game factory monitor: problem overlay with andon flashing, HUD issue list, and a dashboard
// (issues, production flowchart, tables, trends). Optionally still exports status.json for the web dashboard.
//
// CPU notes: one pass over the team's buildings every few seconds (setting, default 2s). The overlay
// only draws cached rectangles that are on screen. File export, map PNG and history are off unless
// enabled in Settings > SCADA / Live Stats.

// ------------------------------------------------------------------ settings
var SET_EXPORT = "livestats-export";     // write status.json/map/history for the web dashboard
var SET_OVERLAY = "livestats-overlay";   // draw problem outlines on the map
var SET_HUD = "livestats-hud";           // show the issue list on the HUD
var SET_INTERVAL = "livestats-interval"; // seconds between scans
function setting(k, d){ return Core.settings.getBool(k, d); }
function intervalSec(){ return Math.max(1, Core.settings.getInt(SET_INTERVAL, 2)); }

// ------------------------------------------------------------------ constants
var SKIP = ["conveyor", "titanium-conveyor", "plastanium-conveyor", "armored-conveyor", "junction",
  "router", "distributor", "sorter", "inverted-sorter", "overflow-gate", "underflow-gate", "bridge-conveyor",
  "phase-conveyor", "conduit", "pulse-conduit", "plated-conduit", "liquid-router", "bridge-conduit",
  "phase-conduit", "liquid-junction", "power-node", "power-node-large", "surge-tower", "diode",
  "copper-wall", "copper-wall-large", "titanium-wall", "titanium-wall-large", "plastanium-wall",
  "plastanium-wall-large", "thorium-wall", "thorium-wall-large", "phase-wall", "phase-wall-large",
  "surge-wall", "surge-wall-large", "door", "door-large", "scrap-wall", "scrap-wall-large",
  "scrap-wall-huge", "scrap-wall-gigantic", "mass-driver", "duct", "duct-router", "duct-bridge",
  "armored-duct", "overflow-duct", "underflow-duct", "reinforced-conduit", "beam-node", "beam-tower"];
var ITEM_STORE = { "container": 1, "vault": 1, "reinforced-container": 1, "reinforced-vault": 1 };
var LIQUID_STORE = { "liquid-container": 1, "liquid-tank": 1, "reinforced-liquid-container": 1, "reinforced-liquid-tank": 1 };
var IGNORE_CATS = { "turret": 1, "units": 1, "effect": 1, "logic": 1, "defense": 1 };
var skip = {};
SKIP.forEach(n => skip[n] = true);

var C_OK = Color.valueOf("4cd17a"), C_STARVED = Color.valueOf("ff5c5c"), C_BACKED = Color.valueOf("ffb340"),
  C_NOPOWER = Color.valueOf("7aa7ff"), C_OFF = Color.valueOf("777777"), C_CORE = Color.valueOf("c9a3ff"),
  C_BG = Color.valueOf("1e1e22");
var STATUS_COLOR = { noInput: C_STARVED, noOutput: C_BACKED, noPower: C_NOPOWER };
var SEV_TAG = { 3: "[#ff5c5c]", 2: "[#ffb340]", 1: "[#9aa0a6]" };

function str(s){ return s == null ? null : String(s); }
function num(n, d){ var p = Math.pow(10, d == null ? 2 : d); return Math.round(Number(n) * p) / p; }
function fmt(n){ n = Number(n); return Math.abs(n) >= 10 ? n.toFixed(0) : n.toFixed(2); }
function keys(o){ var r = []; for(var k in o) r.push(k); return r; }
function findBy(arr, f){ for(var i = 0; i < arr.length; i++) if(f(arr[i])) return arr[i]; return null; }
function uniq(arr){ var s = {}, r = []; arr.forEach(x => { if(x != null && !s[x]){ s[x] = 1; r.push(x); } }); return r; }

// ------------------------------------------------------------------ block metadata (cached per block type)
var metaCache = {};
function blockMeta(block){
  var key = str(block.name);
  if(metaCache[key]) return metaCache[key];
  var inputs = [], liquidsIn = [], outputs = [];
  var power = 0;
  try{
    block.consumers.forEach(c => {
      if(c.items) c.items.forEach(st => inputs.push({ item: str(st.item.name), amount: st.amount }));
      if(c.liquid) liquidsIn.push({ liquid: str(c.liquid.name), perSec: num(c.amount * 60), optional: !!c.optional });
      if(c.usage !== undefined && c.usage > 0) power = num(c.usage * 60);
    });
  }catch(e){}
  try{
    if(block.outputItems) block.outputItems.forEach(st => outputs.push({ item: str(st.item.name), amount: st.amount }));
    else if(block.outputItem) outputs.push({ item: str(block.outputItem.item.name), amount: block.outputItem.amount });
  }catch(e){}
  try{ if(block.outputLiquid) outputs.push({ liquid: str(block.outputLiquid.liquid.name), perSec: num(block.outputLiquid.amount * 60) }); }catch(e){}
  var itemDur = null, craftTime = null;
  try{ if(block.itemDuration) itemDur = num(block.itemDuration / 60, 3); }catch(e){}
  try{ if(block.craftTime) craftTime = num(block.craftTime / 60, 3); }catch(e){}
  return metaCache[key] = { category: str(block.category.name()), size: block.size, inputs: inputs, liquidsIn: liquidsIn,
    outputs: outputs, powerUse: power, craftTimeSec: craftTime, itemDurationSec: itemDur };
}

function storageFill(s){
  if(!s.cap) return 0;
  if(s.kind == "liquid") return Math.min(1, (s.amount || 0) / s.cap);
  var mx = 0;
  for(var k in (s.items || {})) mx = Math.max(mx, s.items[k]);
  return Math.min(1, mx / s.cap);
}

// ------------------------------------------------------------------ scan
// One pass over the team's buildings. `full` adds the own-unit list, needed only for the web export.
function collect(full){
  if(!Vars.state.isGame() || Vars.player == null) return null;
  var team = Vars.player.team();
  var data = team.data();
  var blocks = {}, problems = [], graphs = {}, storage = [], marks = [];

  data.buildings.each(b => {
    var name = str(b.block.name);
    if(ITEM_STORE[name] || LIQUID_STORE[name]){
      try{
        var s = { block: name, x: b.tileX(), y: b.tileY() };
        if(ITEM_STORE[name]){
          s.kind = "item";
          s.cap = b.block.itemCapacity; // per item type
          if(b.linkedCore != null) s.linked = true; // shares core storage
          else{
            var inv = {}, tot = 0;
            b.items.each((it, amt) => { inv[str(it.name)] = amt; tot += amt; });
            s.items = inv; s.total = tot;
          }
        }else{
          s.kind = "liquid";
          s.cap = num(b.block.liquidCapacity, 0);
          var cur = b.liquids.current();
          s.liquid = cur != null ? str(cur.name) : null;
          s.amount = num(b.liquids.currentAmount(), 1);
        }
        s.fill = storageFill(s);
        if(storage.length < 400) storage.push(s);
        if(!s.linked && s.fill >= 0.98) marks.push({ wx: b.x, wy: b.y, sz: b.block.size, color: C_BACKED });
      }catch(err){}
    }
    if(b.power != null && b.power.graph != null){
      var g = b.power.graph;
      var gid = g.getID();
      if(graphs[gid] === undefined){
        graphs[gid] = {
          id: gid,
          producedPerSec: num(g.getLastPowerProduced() * 60),
          neededPerSec: num(g.getLastPowerNeeded() * 60),
          balancePerSec: num(g.getPowerBalance() * 60),
          satisfaction: num(g.getSatisfaction(), 3),
          batteryStored: num(g.getLastPowerStored()),
          batteryCapacity: num(g.getLastCapacity()),
          size: g.all.size,
          x: b.tileX(), y: b.tileY()
        };
      }
    }
    if(skip[name]) return;

    var e = blocks[name];
    if(!e){
      e = blocks[name] = { name: name, count: 0, active: 0, noInput: 0, noOutput: 0, noPower: 0,
        disabled: 0, effSum: 0, meta: blockMeta(b.block) };
    }
    e.count++;
    e.effSum += Number(b.efficiency);
    try{
      var di = b.dominantItem;
      if(di != null){ if(!e.drillItems) e.drillItems = {}; var dn = str(di.name); e.drillItems[dn] = (e.drillItems[dn] || 0) + 1; }
      if(di != null && b.lastDrillSpeed !== undefined){ if(!e.drillRates) e.drillRates = {}; var dn2 = str(di.name); e.drillRates[dn2] = (e.drillRates[dn2] || 0) + Number(b.lastDrillSpeed) * 60; }
      var dl = b.liquidDrop;
      if(dl != null && b.amount !== undefined && b.block.pumpAmount !== undefined){ if(!e.pumpRates) e.pumpRates = {}; var ln2 = str(dl.name); e.pumpRates[ln2] = (e.pumpRates[ln2] || 0) + Number(b.amount) * b.block.pumpAmount * 60 * Number(b.efficiency); }
      if(dl != null){ if(!e.pumpLiquids) e.pumpLiquids = {}; var ln = str(dl.name); e.pumpLiquids[ln] = (e.pumpLiquids[ln] || 0) + 1; }
    }catch(err){}

    var st = "active";
    try{ st = str(b.status().name()); }catch(err){}
    var needsPower = b.block.consPower != null && b.power != null;
    if(needsPower && b.power.status < 0.99 && st != "logicDisable") st = "noPower";
    if(st == "active") e.active++;
    else if(st == "noInput") e.noInput++;
    else if(st == "noOutput") e.noOutput++;
    else if(st == "noPower") e.noPower++;
    else e.disabled++;

    if(STATUS_COLOR[st] && !IGNORE_CATS[e.meta.category] && marks.length < 3000)
      marks.push({ wx: b.x, wy: b.y, sz: b.block.size, color: STATUS_COLOR[st] });

    if(st != "active" && problems.length < 400){
      var p = { block: name, x: b.tileX(), y: b.tileY(), status: st, eff: num(b.efficiency) };
      if(b.items != null && b.items.total() > 0){
        var inv2 = {};
        b.items.each((item, amt) => { inv2[str(item.name)] = amt; });
        p.items = inv2;
      }
      if(needsPower) p.power = num(b.power.status);
      problems.push(p);
    }
  });

  var core = team.core();
  var coreItems = {}, coreCap = 0;
  if(core != null){
    coreCap = core.storageCapacity;
    Vars.content.items().each(it => {
      var a = core.items.get(it);
      if(a > 0) coreItems[str(it.name)] = a;
    });
  }

  var list = [];
  for(var k in blocks){
    var e2 = blocks[k]; e2.avgEff = num(e2.effSum / e2.count, 3); delete e2.effSum;
    if(e2.drillRates) for(var r1 in e2.drillRates) e2.drillRates[r1] = num(e2.drillRates[r1], 3);
    if(e2.pumpRates) for(var r2 in e2.pumpRates) e2.pumpRates[r2] = num(e2.pumpRates[r2], 2);
    list.push(e2);
  }
  var glist = [];
  for(var gk in graphs) glist.push(graphs[gk]);

  // ---- units: enemies always (cheap), own unit list only for export ----
  var units = [], unitTypes = {}, enemyTypes = {}, enemyCount = 0, nearest = null, enemyPos = [];
  Groups.unit.each(u => {
    if(u.dead) return;
    var tn = str(u.type.name);
    var hp = u.maxHealth > 0 ? u.health / u.maxHealth : 1;
    if(u.team == team){
      if(!full) return;
      var ctrl = "ai", cmd = null;
      try{
        if(u.isPlayer()) ctrl = "player";
        else{
          var c = u.controller();
          var cls = str(c.getClass().getSimpleName());
          ctrl = cls == "LogicAI" ? "logic" : cls == "CommandAI" ? "command" : cls.replace("AI", "").toLowerCase();
          if(c.command != null) cmd = str(c.command.name);
        }
      }catch(err){}
      var moving = u.vel.len() > 0.05;
      var t = unitTypes[tn] || (unitTypes[tn] = { type: tn, count: 0, damaged: 0, idle: 0, carrying: 0, cap: null });
      t.count++;
      if(hp < 0.5) t.damaged++;
      if(!moving && ctrl != "player") t.idle++;
      if(u.stack != null && u.stack.amount > 0) t.carrying++;
      if(t.cap === null){ try{ t.cap = Units.getCap(team); }catch(err){ t.cap = -1; } }
      if(units.length < 600){
        var rec = { id: u.id, type: tn, x: u.tileX(), y: u.tileY(), hp: num(hp), ctrl: ctrl, moving: moving };
        if(cmd) rec.cmd = cmd;
        if(u.stack != null && u.stack.amount > 0){ rec.item = str(u.stack.item.name); rec.amt = u.stack.amount; }
        try{ if(u.type.ammoType != null && Vars.state.rules.unitAmmo) rec.ammo = num(u.ammo / u.type.ammoCapacity); }catch(err){}
        try{ if(u.shield > 0) rec.shield = num(u.shield, 0); }catch(err){}
        try{ if(u.payloads != null && u.payloads.size > 0) rec.payload = u.payloads.size; }catch(err){}
        units.push(rec);
      }
    }else if(u.team != Team.derelict){
      enemyCount++;
      var e3 = enemyTypes[tn] || (enemyTypes[tn] = { type: tn, count: 0 });
      e3.count++;
      if(full && enemyPos.length < 300) enemyPos.push([u.tileX(), u.tileY(), tn]);
      if(core != null){
        var d = u.dst(core) / 8;
        if(nearest == null || d < nearest.dist) nearest = { type: tn, x: u.tileX(), y: u.tileY(), dist: num(d, 0), hp: num(hp) };
      }
    }
  });
  var utypes = [], etypes = [];
  for(var k1 in unitTypes) utypes.push(unitTypes[k1]);
  for(var k2 in enemyTypes) etypes.push(enemyTypes[k2]);

  return {
    out: {
      time: Date.now(),
      tick: num(Vars.state.tick, 0),
      paused: Vars.state.isPaused(),
      map: str(Vars.state.map.name()),
      sector: Vars.state.rules.sector != null ? str(Vars.state.rules.sector.name()) : null,
      planet: Vars.state.rules.planet != null ? str(Vars.state.rules.planet.name) : null,
      wave: Vars.state.wave,
      team: str(team.name),
      core: { block: core != null ? str(core.block.name) : null, capacity: coreCap, items: coreItems },
      blocks: list,
      power: glist,
      problems: problems,
      storage: storage,
      units: { list: units, types: utypes },
      enemies: { count: enemyCount, types: etypes, nearest: nearest, list: enemyPos },
      world: { width: Vars.world.width(), height: Vars.world.height(), mapVersion: mapVersion },
      historyKey: histKey(),
      waves: {
        wave: Vars.state.wave,
        countdownSec: num(Vars.state.wavetime / 60, 0),
        timer: Vars.state.rules.waveTimer,
        enemiesAlive: Vars.state.enemies,
        core: core != null ? { x: core.tileX(), y: core.tileY(), hp: num(core.health / core.maxHealth) } : null
      }
    },
    marks: marks
  };
}

// ------------------------------------------------------------------ flow graph (from the game's own block stats)
function isItem(id){ return Vars.content.item(id) != null; }

function buildGraph(raw){
  var made = {}, used = {}, nodes = {}, order = [];
  function add(m, item, f){ (m[item] || (m[item] = [])).push(f); }
  function node(id, b, count, product){
    if(!nodes[id]){
      nodes[id] = { id: id, block: b.name, product: product, count: count, active: b.active, noInput: b.noInput,
        noOutput: b.noOutput, noPower: b.noPower, disabled: b.disabled, avgEff: b.avgEff, total: b.count };
      order.push(id);
    }
    return nodes[id];
  }
  raw.blocks.forEach(b => {
    var m = b.meta || {};
    if(IGNORE_CATS[m.category] || /factory|reconstructor|assembler/.test(b.name)) return;
    var mined = b.drillRates || b.pumpRates;
    if(mined){
      var first = true;
      for(var it in mined){
        var n = (b.drillItems || b.pumpLiquids || {})[it] || 0;
        var id = b.name + ":" + it;
        node(id, b, n, it);
        add(made, it, { node: id, rate: mined[it] });
        if(first) m.liquidsIn.forEach(l => add(used, l.liquid, { node: id, rate: l.perSec * b.count, optional: true }));
        first = false;
      }
      return;
    }
    var ct = m.craftTimeSec, dur = m.itemDurationSec;
    var outs = [], ins = [];
    if(ct){
      m.outputs.forEach(o => outs.push({ id: o.item || o.liquid, perSec: o.item ? o.amount / ct : o.perSec }));
      m.inputs.forEach(i => ins.push({ id: i.item, perSec: i.amount / ct }));
    }else{
      if(dur) m.inputs.forEach(i => ins.push({ id: i.item, perSec: i.amount / dur }));
      m.outputs.forEach(o => { if(o.liquid) outs.push({ id: o.liquid, perSec: o.perSec }); });
    }
    m.liquidsIn.forEach(l => ins.push({ id: l.liquid, perSec: l.perSec, optional: l.optional }));
    if(!outs.length && !ins.length) return;
    var nid = b.name;
    node(nid, b, b.count, outs.length ? outs[0].id : ins[0].id);
    outs.forEach(o => add(made, o.id, { node: nid, rate: o.perSec * b.count * b.avgEff }));
    ins.forEach(i => add(used, i.id, { node: nid, rate: i.perSec * b.count, optional: i.optional }));
  });

  var edges = [], balance = [];
  var items = uniq(keys(made).concat(keys(used)));
  items.forEach(item => {
    var P = made[item] || [], Cn = used[item] || [];
    var totalMade = 0, totalDemand = 0, boost = 0;
    P.forEach(f => totalMade += f.rate);
    Cn.forEach(f => { totalDemand += f.rate; if(f.optional) boost += f.rate; });
    balance.push({ item: item, made: totalMade, demand: totalDemand, boostDemand: boost,
      producers: P.map(p => p.node), consumers: Cn.map(c => c.node) });
    var coreable = isItem(item); // only solid items go in/out of the core
    var short = totalDemand > 0 && totalMade < totalDemand * 0.95;
    if(!P.length){
      if(coreable) Cn.forEach(c => edges.push({ s: "core-in", t: c.node, item: item, rate: c.rate, state: "core" }));
      return;
    }
    P.forEach(p => {
      var share = totalMade > 0 ? p.rate / totalMade : 1 / P.length;
      Cn.forEach(c => {
        if(c.node == p.node) return;
        edges.push({ s: p.node, t: c.node, item: item, rate: Math.min(totalMade, totalDemand) * (c.rate / totalDemand) * share,
          state: short ? "short" : "ok", optional: c.optional });
      });
      var surplus = Math.max(0, totalMade - totalDemand);
      if(coreable && surplus > 0.001 && totalMade > 0) edges.push({ s: p.node, t: "core-out", item: item, rate: surplus * share, state: "ok" });
    });
  });
  balance.sort((a, b) => (a.made - a.demand) - (b.made - b.demand));

  // ---- layered layout: sources left, consumers right ----
  var hasIn = false, hasOut = false;
  edges.forEach(e => { if(e.s == "core-in") hasIn = true; if(e.t == "core-out") hasOut = true; });
  if(hasIn){ nodes["core-in"] = { id: "core-in", core: true, label: "core (stock)" }; order.unshift("core-in"); }
  var rank = {};
  order.forEach(id => rank[id] = 0);
  for(var pass = 0; pass < order.length; pass++){
    var changed = false;
    edges.forEach(e => {
      if(e.t == "core-out" || rank[e.s] == null || rank[e.t] == null) return;
      var r = Math.min(rank[e.s] + 1, order.length);
      if(r > rank[e.t]){ rank[e.t] = r; changed = true; }
    });
    if(!changed) break;
  }
  var maxRank = 0;
  order.forEach(id => maxRank = Math.max(maxRank, rank[id]));
  if(hasOut){ nodes["core-out"] = { id: "core-out", core: true, label: "core (surplus)" }; order.push("core-out"); rank["core-out"] = maxRank + 1; maxRank++; }
  var cols = [];
  for(var c = 0; c <= maxRank; c++) cols.push([]);
  order.forEach(id => cols[rank[id]].push(id));
  cols = cols.filter(col => col.length);
  // order each column by the average row of its suppliers (fewer crossings)
  var row = {};
  cols.forEach((col, ci) => {
    if(ci > 0){
      col.forEach(id => {
        var sum = 0, n = 0;
        edges.forEach(e => { if(e.t == id && row[e.s] != null){ sum += row[e.s]; n++; } });
        nodes[id].bary = n ? sum / n : 1e9;
      });
      col.sort((a, b) => nodes[a].bary - nodes[b].bary);
    }
    col.forEach((id, ri) => { row[id] = ri; nodes[id].col = ci; nodes[id].row = ri; });
  });
  var maxRows = 0;
  cols.forEach(col => maxRows = Math.max(maxRows, col.length));
  return { nodes: nodes, order: order, edges: edges, balance: balance, cols: cols.length, rows: maxRows };
}

// ------------------------------------------------------------------ analysis (issues)
function explainStarved(b, raw, balance){
  var inputs = b.meta.inputs.map(i => ({ id: i.item, perCraft: i.amount }))
    .concat(b.meta.liquidsIn.filter(l => !l.optional).map(l => ({ id: l.liquid })));
  if(!inputs.length) return "Not getting enough input.";
  var starved = raw.problems.filter(p => p.block == b.name && p.status == "noInput");
  inputs.forEach(i => {
    if(i.perCraft !== undefined && starved.length) i.missing = starved.filter(p => ((p.items || {})[i.id] || 0) < i.perCraft).length;
  });
  inputs.sort((a, c) => (c.missing == null ? -1 : c.missing) - (a.missing == null ? -1 : a.missing));
  var anyKnown = inputs.some(i => i.missing > 0);
  var suspects = anyKnown ? inputs.filter(i => i.missing == null || i.missing > 0) : inputs;
  return suspects.map(i => {
    var who = i.missing != null && starved.length ? " (" + i.missing + "/" + starved.length + " starved ones are out of it)" : "";
    var bal = findBy(balance, x => x.item == i.id);
    if(!bal || !bal.producers.length){
      if(!isItem(i.id)) return i.id + who + ": nothing on the map makes it. Build a pump/extractor for it.";
      var stock = raw.core.items[i.id] || 0;
      return stock <= 0
        ? i.id + who + ": nothing on the map makes it and the core has none. Build " + i.id + " production."
        : i.id + who + ": comes straight from the core (" + stock + " in stock), so the core-to-building route is the limit (unloader or belt throughput).";
    }
    var pct = bal.demand > 0 ? Math.round(bal.made / bal.demand * 100) : 100;
    if(bal.made < bal.demand * 0.95){
      var names = uniq(bal.producers.map(p => p.split(":")[0]));
      var prods = raw.blocks.filter(x => names.indexOf(x.name) >= 0);
      var tot = 0, np = 0, ni = 0, no = 0;
      prods.forEach(x => { tot += x.count; np += x.noPower; ni += x.noInput; no += x.noOutput; });
      var nm = names.join(", ");
      var cause = "Add more " + nm;
      if(tot && np / tot >= 0.25) cause = np + "/" + tot + " of its producers (" + nm + ") lack power";
      else if(tot && ni / tot >= 0.25) cause = ni + "/" + tot + " of its producers (" + nm + ") are starved themselves, so look further upstream";
      else if(tot && no / tot >= 0.25) cause = no + "/" + tot + " producers (" + nm + ") are backed up, so it's made but not delivered (check routing)";
      return i.id + who + ": only " + fmt(bal.made) + "/s made vs " + fmt(bal.demand) + "/s wanted (" + pct + "%). " + cause + ".";
    }
    return i.id + who + ": enough is made overall (" + fmt(bal.made) + "/s vs " + fmt(bal.demand) + "/s), so it isn't reaching these buildings. Check belt/pipe routing and throughput.";
  }).join("\n");
}

function firstProblem(raw, block, status){
  var p = findBy(raw.problems, x => x.block == block && (!status || x.status == status));
  return p ? [p.x, p.y] : null;
}

function analyze(raw, balance, rates){
  var issues = [];
  raw.power.forEach(g => {
    if(g.neededPerSec <= 0 && g.producedPerSec <= 0) return;
    if(g.satisfaction < 0.99)
      issues.push({ sev: 3, title: "Power grid at " + Math.round(g.satisfaction * 100) + "%", detail: "Making " + fmt(g.producedPerSec) + "/s, needs " + fmt(g.neededPerSec) + "/s across " + g.size + " buildings.", where: [g.x, g.y] });
    else if(g.balancePerSec < 0 && g.batteryCapacity > 0)
      issues.push({ sev: 2, title: "Grid draining batteries", detail: fmt(g.balancePerSec) + "/s, about " + (g.batteryStored / -g.balancePerSec / 60).toFixed(1) + " min left.", where: [g.x, g.y] });
  });
  raw.blocks.forEach(b => {
    if(!b.count || IGNORE_CATS[b.meta.category] || /container|vault|battery|tank/.test(b.name)) return;
    if(b.noInput / b.count >= 0.25) issues.push({ sev: b.noInput / b.count >= 0.5 ? 3 : 2, title: b.name + ": " + b.noInput + "/" + b.count + " starved", detail: explainStarved(b, raw, balance), where: firstProblem(raw, b.name, "noInput") });
    if(b.noOutput / b.count >= 0.25) issues.push({ sev: 2, title: b.name + ": " + b.noOutput + "/" + b.count + " backed up", detail: "Output has nowhere to go. Downstream belts, consumers or the core are full.", where: firstProblem(raw, b.name, "noOutput") });
    if(b.noPower / b.count >= 0.25) issues.push({ sev: 2, title: b.name + ": " + b.noPower + "/" + b.count + " under-powered", detail: "Not enough power reaching these.", where: firstProblem(raw, b.name, "noPower") });
  });
  balance.forEach(x => {
    if(x.demand > 0 && x.producers.length && x.made < x.demand * 0.9 && x.demand - x.boostDemand > x.made)
      issues.push({ sev: 2, title: x.item + " supply short", detail: "Making " + fmt(x.made) + "/s, buildings want " + fmt(x.demand) + "/s at full speed (" + Math.round(x.made / x.demand * 100) + "%)" + (x.boostDemand > 0 ? ", of which " + fmt(x.boostDemand) + "/s is optional boost" : "") + "." });
  });
  var n = raw.enemies.nearest;
  if(n && n.dist < 40) issues.push({ sev: n.dist < 20 ? 3 : 2, title: "Enemy " + n.type + " " + n.dist + " tiles from core", detail: raw.enemies.count + " enemies alive.", where: [n.x, n.y] });
  var wc = raw.waves.core;
  if(wc && wc.hp < 0.9) issues.push({ sev: 3, title: "Core at " + Math.round(wc.hp * 100) + "% health", detail: "Your core is taking damage.", where: [wc.x, wc.y] });
  var cap = raw.core.capacity;
  for(var item in raw.core.items){
    var amt = raw.core.items[item], r = rates[item];
    if(cap && amt >= cap && (r == null || r >= 0)) issues.push({ sev: 1, title: "Core full of " + item, detail: amt + "/" + cap + ". Extra " + item + " is wasted." });
    if(r != null && r < 0 && amt > 0){
      var mins = amt / -r;
      if(mins < 15) issues.push({ sev: mins < 5 ? 3 : 2, title: item + " draining from core", detail: fmt(r) + "/min, empty in about " + mins.toFixed(1) + " min." });
    }
  }
  var stores = raw.storage.filter(s => !s.linked);
  var full = stores.filter(s => s.fill >= 0.98);
  if(full.length){
    var what = uniq(full.map(s => {
      if(s.kind == "liquid") return s.liquid;
      var best = null, bv = -1;
      for(var k in (s.items || {})) if(s.items[k] > bv){ bv = s.items[k]; best = k; }
      return best;
    })).join(", ");
    issues.push({ sev: 2, title: full.length + " storage block" + (full.length > 1 ? "s" : "") + " full", detail: "Full of " + (what || "stock") + ". Anything feeding them will back up; add an unloader/consumer or link to the core.", where: [full[0].x, full[0].y] });
  }
  var empty = stores.filter(s => s.kind == "liquid" && (s.amount || 0) < 0.01);
  if(empty.length) issues.push({ sev: 1, title: empty.length + " empty tank" + (empty.length > 1 ? "s" : ""), detail: "No liquid in buffer; anything drawing from it will stall.", where: [empty[0].x, empty[0].y] });
  issues.sort((a, b) => b.sev - a.sev);
  return issues;
}

// ------------------------------------------------------------------ state + trends
var S = { raw: null, marks: [], graph: null, issues: [], rates: {}, problemFrac: 0, andon: null };
var TREND_MAX = 360;    // samples kept in memory (one per scan; 2s interval -> 12 min)
var trend = [];         // { t, prod, need, stored, cap, active, total, core:{item:amt} }

function pushTrend(raw){
  var prod = 0, need = 0, stored = 0, cap = 0, active = 0, total = 0;
  raw.power.forEach(g => { prod += g.producedPerSec; need += g.neededPerSec; stored += g.batteryStored; cap += g.batteryCapacity; });
  raw.blocks.forEach(b => { if(IGNORE_CATS[b.meta.category]) return; active += b.active; total += b.count - b.disabled; });
  var core = {};
  for(var k in raw.core.items) core[k] = raw.core.items[k];
  trend.push({ t: Time.millis(), prod: prod, need: need, stored: stored, cap: cap, active: active, total: total, core: core });
  if(trend.length > TREND_MAX) trend.shift();
}

// per-minute core item rates over the last ~60s
function coreRates(){
  var rates = {};
  if(trend.length < 2) return rates;
  var last = trend[trend.length - 1], first = trend[0];
  for(var i = trend.length - 1; i >= 0; i--){ first = trend[i]; if(last.t - trend[i].t >= 60000) break; }
  var mins = (last.t - first.t) / 60000;
  if(mins < 0.2) return rates;
  uniq(keys(last.core).concat(keys(first.core))).forEach(k => rates[k] = ((last.core[k] || 0) - (first.core[k] || 0)) / mins);
  return rates;
}

function andonLevel(frac){ return frac >= 0.5 ? "fast" : frac >= 0.1 ? "slow" : null; }
function andonAlpha(level){
  if(level == "fast") return (Time.time % 42) < 21 ? 1 : 0.15;            // ~0.7s hard blink
  if(level == "slow") return 0.35 + 0.65 * Mathf.absin(Time.time, 15, 1); // ~1.6s pulse
  return 1;
}

function refresh(){
  var full = setting(SET_EXPORT, false);
  var res = collect(full);
  if(res == null) return;
  var raw = res.out;
  S.raw = raw;
  S.marks = res.marks;
  pushTrend(raw);
  S.rates = coreRates();
  S.graph = buildGraph(raw);
  S.issues = analyze(raw, S.graph.balance, S.rates);
  var prob = 0, tot = 0;
  raw.blocks.forEach(b => { if(IGNORE_CATS[b.meta.category]) return; tot += b.count - b.disabled; prob += b.noInput + b.noOutput + b.noPower; });
  S.problemFrac = tot ? prob / tot : 0;
  S.andon = andonLevel(S.problemFrac);
  if(full) exportFiles(raw);
  rebuildHud();
  if(dash.dialog != null && dash.dialog.isShown()) dash.rebuild();
}

// ------------------------------------------------------------------ web export (optional)
var outFile = Vars.dataDirectory.child("live/status.json");
var tmpFile = Vars.dataDirectory.child("live/status.tmp");
var mapVersion = 0, lastMapKey = null, exportCount = 0, lastMapTime = 0;
function histKey(){
  var k = Vars.state.rules.sector != null ? (str(Vars.state.rules.sector.planet.name) + "-" + Vars.state.rules.sector.id) : str(Vars.state.map.name());
  return k.replace(/[^A-Za-z0-9_-]/g, "_");
}
function exportFiles(raw){
  try{
    tmpFile.writeString(JSON.stringify(raw), false);
    tmpFile.moveTo(outFile);
    exportCount++;
    if(exportCount % 5 == 0) appendHistory(raw);
    var key = histKey();
    if(key != lastMapKey || Time.millis() - lastMapTime > 300000){ lastMapKey = key; lastMapTime = Time.millis(); writeMap(); }
  }catch(err){ Log.err("[live-stats] export: " + err); }
}
function writeMap(){
  var pix = MapIO.generatePreview(Vars.world.tiles);
  var tmp = Vars.dataDirectory.child("live/map.tmp.png");
  PixmapIO.writePng(tmp, pix);
  pix.dispose();
  tmp.moveTo(Vars.dataDirectory.child("live/map.png"));
  mapVersion++;
}
function appendHistory(out){
  var prod = 0, need = 0, stored = 0, cap = 0;
  out.power.forEach(g => { prod += g.producedPerSec; need += g.neededPerSec; stored += g.batteryStored; cap += g.batteryCapacity; });
  var run = {};
  out.blocks.forEach(b => {
    var c = b.meta.category;
    if(c == "crafting" || c == "production" || c == "power" || c == "units") run[b.name] = [b.count, b.active, b.noInput, b.noOutput, b.noPower];
  });
  var line = { t: out.time, w: out.wave, p: [num(prod, 0), num(need, 0), num(stored, 0), num(cap, 0)], run: run,
    core: out.core.items, u: out.units.list.length, e: out.enemies.count };
  var dir = Vars.dataDirectory.child("live/history");
  dir.mkdirs();
  var f = dir.child(out.historyKey + ".ndjson");
  if(f.exists() && f.length() > 20 * 1024 * 1024) f.moveTo(dir.child(out.historyKey + ".old.ndjson"));
  f.writeString(JSON.stringify(line) + "\n", true);
}

// ------------------------------------------------------------------ map overlay (problem outlines + andon flash)
Events.run(Trigger.draw, () => {
  if(!setting(SET_OVERLAY, true) || !Vars.state.isGame() || !S.marks.length) return;
  var a = andonAlpha(S.andon || "slow");
  var cam = Core.camera, cx = cam.position.x, cy = cam.position.y, hw = cam.width / 2 + 32, hh = cam.height / 2 + 32;
  Draw.z(Layer.overlayUI);
  Lines.stroke(1.5);
  for(var i = 0; i < S.marks.length; i++){
    var m = S.marks[i];
    if(Math.abs(m.wx - cx) > hw || Math.abs(m.wy - cy) > hh) continue;
    var s = m.sz * Vars.tilesize;
    Draw.color(m.color, 0.18 * a);
    Fill.rect(m.wx, m.wy, s, s);
    Draw.color(m.color, a);
    Lines.rect(m.wx - s / 2, m.wy - s / 2, s, s);
  }
  Draw.reset();
});

function panTo(where){
  if(!where) return;
  try{ Vars.control.input.panCamera(Tmp.v1.set(where[0] * Vars.tilesize, where[1] * Vars.tilesize)); }
  catch(err){ Core.camera.position.set(where[0] * Vars.tilesize, where[1] * Vars.tilesize); }
}

// ------------------------------------------------------------------ HUD panel
var hud = { list: null };
function rebuildHud(){
  if(hud.list == null) return;
  var t = hud.list;
  t.clear();
  if(!setting(SET_HUD, true) || S.raw == null) return;
  var pct = Math.round(S.problemFrac * 100);
  t.add((S.andon == "fast" ? "[#ff5c5c]" : S.andon == "slow" ? "[#ffb340]" : "[#4cd17a]") + "Factory " + (100 - pct) + "% running[]").left().row();
  var shown = 0;
  S.issues.forEach(is => {
    if(shown >= 5) return;
    shown++;
    var b = t.button(SEV_TAG[is.sev] + is.title + "[]", Styles.nonet, () => panTo(is.where)).left().growX().get();
    b.getLabel().setAlignment(Align.left);
    b.getLabel().setFontScale(0.8);
    b.getLabel().setWrap(true);
    t.row();
  });
  if(S.issues.length > 5) t.add("[lightgray]+" + (S.issues.length - 5) + " more in the dashboard[]").left().get().setFontScale(0.75);
}

Events.on(ClientLoadEvent, e => {
  try{
    Vars.ui.settings.addCategory("SCADA / Live Stats", Icon.chartBar, t => {
      t.checkPref(SET_OVERLAY, true);
      t.checkPref(SET_HUD, true, v => rebuildHud());
      t.sliderPref(SET_INTERVAL, 2, 1, 10, 1, v => v + "s");
      t.checkPref(SET_EXPORT, false);
    });
  }catch(err){ Log.err("[live-stats] settings: " + err); }

  // cons() picks Group.fill(Cons); a bare arrow is ambiguous with fill(DrawRect) and crashes Rhino
  Vars.ui.hudGroup.fill(cons(t => {
    t.name = "livestats-hud";
    t.right().marginRight(4);
    // Element has a public `visible` field, so Rhino resolves t.visible to the boolean; set the Boolp field directly
    t.visibility = () => Vars.ui.hudfrag.shown && Vars.state.isGame() && !Vars.ui.minimapfrag.shown();
    t.table(Styles.black6, p => {
      p.margin(6);
      p.table(btns => {
        btns.button(Icon.chartBar, Styles.cleari, () => dash.show()).size(40).tooltip("SCADA dashboard");
        btns.button(Icon.eye, Styles.clearTogglei, () => Core.settings.put(SET_OVERLAY, !setting(SET_OVERLAY, true)))
          .size(40).checked(b => setting(SET_OVERLAY, true)).tooltip("Problem overlay");
        btns.button(Icon.list, Styles.clearTogglei, () => { Core.settings.put(SET_HUD, !setting(SET_HUD, true)); rebuildHud(); })
          .size(40).checked(b => setting(SET_HUD, true)).tooltip("Issue list");
      }).left().row();
      p.table(l => { hud.list = l; l.left(); }).width(260).left();
    });
  }));
});

// ------------------------------------------------------------------ dashboard dialog
var dash = { dialog: null, tab: "issues", flowScroll: null };

dash.show = function(){
  if(dash.dialog == null){
    var d = new BaseDialog("Mindustry SCADA");
    d.addCloseButton();
    dash.dialog = d;
    d.shown(() => dash.rebuild());
  }
  dash.dialog.show();
};

dash.rebuild = function(){
  var d = dash.dialog;
  var keep = dash.flowScroll != null ? [dash.flowScroll.getScrollX(), dash.flowScroll.getScrollY()] : null;
  d.cont.clear();
  var tabs = [["issues", "Issues"], ["flow", "Flow"], ["buildings", "Buildings"], ["items", "Items"], ["storage", "Storage"], ["power", "Power"], ["trends", "Trends"]];
  d.cont.table(bar => {
    tabs.forEach(tb => {
      bar.button(tb[1], Styles.flatTogglet, () => { if(dash.tab != tb[0]){ dash.tab = tb[0]; dash.flowScroll = null; dash.rebuild(); } })
        .checked(b => dash.tab == tb[0]).size(120, 44);
    });
  }).row();
  if(S.raw == null){ d.cont.add("No data yet. Load a map.").pad(20); return; }
  var r = S.raw;
  d.cont.add("[lightgray]" + r.map + "  |  wave " + r.wave + "  |  " + Math.round(S.problemFrac * 100) + "% of buildings have a problem  |  updates every " + intervalSec() + "s[]").pad(4).row();
  var body = new Table();
  body.top().left();
  try{ dash["tab_" + dash.tab](body); }catch(err){ body.add("[scarlet]" + err + "[]"); Log.err("[live-stats] tab: " + err); }
  if(dash.tab == "flow"){
    d.cont.add(body).grow();
    if(keep != null && dash.flowScroll != null){ dash.flowScroll.layout(); dash.flowScroll.setScrollXForce(keep[0]); dash.flowScroll.setScrollYForce(keep[1]); }
  }else{
    d.cont.pane(body).grow().scrollX(false);
  }
};

function header(t, cells){
  cells.forEach(c => t.add("[lightgray]" + c + "[]").left().padRight(14));
  t.row();
}
function icon(name){
  var c = Vars.content.item(name) || Vars.content.liquid(name) || Vars.content.block(name);
  return c != null ? c.uiIcon : null;
}
function iconCell(t, name){
  var ic = icon(name);
  if(ic) t.image(ic).size(24).padRight(6); else t.add("");
}
function goTo(t, where){
  if(where) t.button("Go to", Styles.flatt, () => { panTo(where); dash.dialog.hide(); }).size(70, 28); else t.add("");
}

dash.tab_issues = function(t){
  if(!S.issues.length){ t.add("[#4cd17a]No issues. Everything is running.[]").pad(10); return; }
  var w = Math.min(Core.graphics.getWidth() / Scl.scl(1) - 200, 900);
  S.issues.forEach(is => {
    t.table(Styles.black3, row => {
      row.margin(6).left();
      row.add(SEV_TAG[is.sev] + is.title + "[]").left().growX();
      goTo(row, is.where);
      row.row();
      row.add("[lightgray]" + is.detail + "[]").left().wrap().width(w).colspan(2);
    }).growX().pad(3).row();
  });
};

// solid bars drawn directly (cheaper than nested tables)
function statusBar(b){
  return extend(Element, {
    draw(){
      var segs = [[b.active, C_OK], [b.noInput, C_STARVED], [b.noOutput, C_BACKED], [b.noPower, C_NOPOWER], [b.disabled, C_OFF]];
      var x = this.x, cy = this.y + this.height / 2;
      Draw.color(Color.darkGray);
      Fill.rect(this.x + this.width / 2, cy, this.width, this.height);
      for(var i = 0; i < segs.length; i++){
        var w = this.width * segs[i][0] / b.count;
        if(w <= 0) continue;
        Draw.color(segs[i][1]);
        Fill.rect(x + w / 2, cy, w, this.height);
        x += w;
      }
      Draw.reset();
    }
  });
}
function fillBar(frac, color){
  return extend(Element, {
    draw(){
      var cy = this.y + this.height / 2;
      Draw.color(Color.darkGray);
      Fill.rect(this.x + this.width / 2, cy, this.width, this.height);
      var w = this.width * Math.max(0, Math.min(1, frac));
      Draw.color(color);
      Fill.rect(this.x + w / 2, cy, w, this.height);
      Draw.reset();
    }
  });
}

dash.tab_buildings = function(t){
  var bs = S.raw.blocks.filter(b => b.count && !IGNORE_CATS[b.meta.category] && !/container|vault|battery|tank/.test(b.name));
  bs.sort((a, b) => ((b.count - b.active) / b.count) - ((a.count - a.active) / a.count) || b.count - a.count);
  header(t, ["", "Block", "#", "Eff", "Status", ""]);
  bs.forEach(b => {
    iconCell(t, b.name);
    t.add((b.active / b.count < 0.75 ? "[#ff5c5c]" : "") + b.name).left().padRight(14);
    t.add("" + b.count).right().padRight(14);
    t.add(Math.round(b.avgEff * 100) + "%").right().padRight(14);
    t.add(statusBar(b)).size(220, 14).padRight(14);
    goTo(t, firstProblem(S.raw, b.name, null));
    t.row();
  });
  t.add("[lightgray]bar: [#4cd17a]running[] [#ff5c5c]starved[] [#ffb340]backed up[] [#7aa7ff]no power[] [#777777]disabled[]   Go to = first building with a problem[]").colspan(6).left().padTop(8);
};

dash.tab_items = function(t){
  t.add("[accent]Production balance[] [lightgray](per second, demand at full speed)[]").left().colspan(6).padBottom(6).row();
  header(t, ["", "Item", "Made", "Demand", "Net", "Made by -> used by"]);
  S.graph.balance.forEach(x => {
    var net = x.made - x.demand;
    iconCell(t, x.item);
    t.add(x.item).left().padRight(14);
    t.add(fmt(x.made)).right().padRight(14);
    t.add(fmt(x.demand) + (x.boostDemand > 0 ? " [lightgray](" + fmt(x.boostDemand) + " boost)[]" : "")).right().padRight(14);
    t.add((x.demand > 0 && net < -0.01 ? "[#ff5c5c]" : "[#4cd17a]") + (net > 0 ? "+" : "") + fmt(net) + "[]").right().padRight(14);
    t.add("[lightgray]" + (uniq(x.producers.map(p => p.split(":")[0])).join(", ") || "core") + " -> " + (x.consumers.join(", ") || "core") + "[]").left().wrap().width(420);
    t.row();
  });
  t.add("[accent]Core[] [lightgray](" + (S.raw.core.block || "none") + ", cap " + S.raw.core.capacity + ")[]").left().colspan(6).padTop(16).padBottom(6).row();
  header(t, ["", "Item", "Stock", "Per min", "Fill", ""]);
  keys(S.raw.core.items).sort((a, b) => S.raw.core.items[b] - S.raw.core.items[a]).forEach(k => {
    var amt = S.raw.core.items[k], r = S.rates[k];
    iconCell(t, k);
    t.add(k).left().padRight(14);
    t.add("" + amt).right().padRight(14);
    t.add(r == null ? "-" : (r < -0.5 ? "[#ff5c5c]" : r > 0.5 ? "[#4cd17a]" : "[lightgray]") + (r > 0 ? "+" : "") + fmt(r) + "[]").right().padRight(14);
    var f = S.raw.core.capacity ? amt / S.raw.core.capacity : 0;
    t.add(fillBar(f, f >= 0.98 ? C_BACKED : C_OK)).size(160, 12).padRight(14);
    t.add("").row();
  });
};

dash.tab_storage = function(t){
  var st = S.raw.storage.slice().sort((a, b) => b.fill - a.fill);
  if(!st.length){ t.add("[lightgray]No containers, vaults or tanks.[]").pad(10); return; }
  header(t, ["", "Block", "X", "Y", "Fill", "Contents", ""]);
  st.forEach(s => {
    iconCell(t, s.block);
    t.add(s.block).left().padRight(14);
    t.add("" + s.x).right().padRight(10);
    t.add("" + s.y).right().padRight(14);
    if(s.linked) t.add("[lightgray]linked to core[]").left().padRight(14);
    else t.table(c => {
      c.add(fillBar(s.fill, s.fill >= 0.98 ? C_BACKED : s.fill < 0.05 ? C_STARVED : C_OK)).size(140, 12).padRight(6);
      c.add(Math.round(s.fill * 100) + "%");
    }).left().padRight(14);
    var contents = "";
    if(s.kind == "liquid") contents = s.liquid ? s.liquid + ": " + Math.round(s.amount) + "/" + s.cap : "empty";
    else if(!s.linked){
      var ks = keys(s.items || {}).sort((a, b) => s.items[b] - s.items[a]);
      contents = ks.length ? ks.map(k => k + ":" + s.items[k]).join("  ") : "empty (" + s.cap + "/item)";
    }
    t.add("[lightgray]" + contents + "[]").left().wrap().width(360).padRight(10);
    goTo(t, [s.x, s.y]);
    t.row();
  });
};

dash.tab_power = function(t){
  var gs = S.raw.power.filter(g => g.neededPerSec > 0 || g.producedPerSec > 0).sort((a, b) => a.satisfaction - b.satisfaction);
  if(!gs.length){ t.add("[lightgray]No power grids.[]").pad(10); return; }
  header(t, ["Grid", "Made/s", "Needed/s", "Balance/s", "Satisfaction", "Battery", ""]);
  gs.forEach(g => {
    t.add("#" + g.id + " [lightgray](" + g.size + " blocks)[]").left().padRight(14);
    t.add(fmt(g.producedPerSec)).right().padRight(14);
    t.add(fmt(g.neededPerSec)).right().padRight(14);
    t.add((g.balancePerSec < 0 ? "[#ff5c5c]" : "[#4cd17a]") + fmt(g.balancePerSec) + "[]").right().padRight(14);
    t.add(fillBar(g.satisfaction, g.satisfaction < 0.99 ? C_STARVED : C_OK)).size(140, 12).padRight(14);
    t.add(g.batteryCapacity > 0 ? fmt(g.batteryStored) + "/" + fmt(g.batteryCapacity) : "-").right().padRight(14);
    goTo(t, [g.x, g.y]);
    t.row();
  });
};

// ---- flowchart: custom-drawn layered graph inside a draggable scroll pane ----
var NODE_W = 200, NODE_H = 58, GAP_X = 120, GAP_Y = 22, PAD = 30;
function nodePos(n, el){
  var w = Scl.scl(NODE_W), h = Scl.scl(NODE_H), gx = Scl.scl(GAP_X), gy = Scl.scl(GAP_Y), pad = Scl.scl(PAD);
  return { x: el.x + pad + n.col * (w + gx), y: el.y + el.height - pad - h - n.row * (h + gy), w: w, h: h };
}
function edgeColor(e){ return e.state == "short" ? C_STARVED : e.state == "core" ? C_CORE : e.optional ? C_OFF : C_OK; }

dash.tab_flow = function(t){
  var g = S.graph;
  if(!g.order.length){ t.add("[lightgray]Nothing producing yet.[]").pad(10); return; }
  var prefW = Scl.scl(PAD * 2 + g.cols * NODE_W + Math.max(0, g.cols - 1) * GAP_X);
  var prefH = Scl.scl(PAD * 2 + g.rows * NODE_H + Math.max(0, g.rows - 1) * GAP_Y);
  var font = Fonts.outline;
  var canvas = extend(Element, {
    getPrefWidth(){ return prefW; },
    getPrefHeight(){ return prefH; },
    draw(){
      var el = this, gr = g;
      gr.edges.forEach(e => {
        var a = gr.nodes[e.s], b = gr.nodes[e.t];
        if(!a || !b || a.col == null || b.col == null) return;
        var pa = nodePos(a, el), pb = nodePos(b, el);
        var x1 = pa.x + pa.w, y1 = pa.y + pa.h / 2, x2 = pb.x, y2 = pb.y + pb.h / 2;
        var back = x2 <= x1;
        Draw.color(edgeColor(e), 0.85);
        Lines.stroke(Scl.scl(e.rate >= 5 ? 3 : e.rate >= 1 ? 2 : 1.2));
        var lx, ly;
        if(back){ // loop: route under the boxes
          var by = Math.min(pa.y, pb.y) - Scl.scl(12);
          Lines.curve(x1, y1, x1 + Scl.scl(60), by, x2 - Scl.scl(60), by, x2, y2, 24);
          lx = (x1 + x2) / 2; ly = by;
        }else{
          var mx = (x1 + x2) / 2;
          Lines.curve(x1, y1, mx, y1, mx, y2, x2, y2, 24);
          lx = x2 - Scl.scl(50); ly = y1 + (y2 - y1) * 0.9;
        }
        var s = Scl.scl(6);
        Fill.tri(x2, y2, x2 - s * 1.4, y2 + s * 0.7, x2 - s * 1.4, y2 - s * 0.7);
        var ic = icon(e.item);
        Draw.color(Color.white);
        if(ic) Draw.rect(ic, lx - Scl.scl(10), ly, Scl.scl(14), Scl.scl(14));
        font.draw(fmt(e.rate) + "/s", lx, ly + Scl.scl(5), Color.white, 0.75, false, Align.left);
      });
      gr.order.forEach(id => {
        var n = gr.nodes[id];
        if(n.col == null) return;
        var p = nodePos(n, el);
        var border = C_OK, frac = 0, alpha = 1;
        if(n.core) border = C_CORE;
        else{
          var live = n.total - n.disabled;
          frac = live > 0 ? (n.noInput + n.noOutput + n.noPower) / live : 0;
          if(frac >= 0.1) border = n.noInput >= n.noOutput && n.noInput >= n.noPower ? C_STARVED : n.noOutput >= n.noPower ? C_BACKED : C_NOPOWER;
          if(n.total && n.disabled == n.total) border = C_OFF;
          var lvl = andonLevel(frac);
          if(lvl) alpha = andonAlpha(lvl);
        }
        Draw.color(C_BG, 0.95);
        Fill.rect(p.x + p.w / 2, p.y + p.h / 2, p.w, p.h);
        if(frac >= 0.1){ Draw.color(border, 0.22 * alpha); Fill.rect(p.x + p.w / 2, p.y + p.h / 2, p.w, p.h); }
        Draw.color(border, alpha);
        Lines.stroke(Scl.scl(2));
        Lines.rect(p.x, p.y, p.w, p.h);
        var isz = Scl.scl(34);
        var bic = icon(n.core ? "core-shard" : n.block);
        Draw.color(Color.white);
        if(bic) Draw.rect(bic, p.x + Scl.scl(6) + isz / 2, p.y + p.h / 2, isz, isz);
        var tx = p.x + Scl.scl(12) + isz;
        if(n.core){
          font.draw(n.label, tx, p.y + p.h / 2 + Scl.scl(6), Color.white, 0.85, false, Align.left);
        }else{
          font.draw(n.count + "x " + n.block, tx, p.y + p.h - Scl.scl(8), Color.white, 0.75, false, Align.left);
          var pic = icon(n.product);
          if(pic){ Draw.color(Color.white); Draw.rect(pic, tx + Scl.scl(7), p.y + Scl.scl(16), Scl.scl(14), Scl.scl(14)); }
          var stat = Math.round(n.avgEff * 100) + "%";
          if(n.noInput) stat += "  [#ff5c5c]" + n.noInput + " starved[]";
          if(n.noOutput) stat += "  [#ffb340]" + n.noOutput + " full[]";
          if(n.noPower) stat += "  [#7aa7ff]" + n.noPower + " no pwr[]";
          font.draw(stat, tx + Scl.scl(18), p.y + Scl.scl(22), Color.white, 0.7, false, Align.left);
        }
      });
      Draw.reset();
    }
  });
  var pane = new ScrollPane(canvas);
  pane.setFlickScroll(true);
  pane.setOverscroll(false, false);
  dash.flowScroll = pane;
  t.add(pane).grow();
  t.row();
  t.add("[lightgray]Drag to pan. Lines: [#4cd17a]supplied[] [#ff5c5c]short[] [#c9a3ff]from core[] [#777777]optional boost[]. Boxes flash when 10%+ (slow) or 50%+ (fast) have a problem.[]").left().pad(4);
};

// ---- trends: line charts from the in-memory samples ----
function lineChart(series, opts){
  return extend(Element, {
    getPrefHeight(){ return Scl.scl(opts.height || 170); },
    draw(){
      var el = this, font = Fonts.outline;
      var x0 = el.x + Scl.scl(50), y0 = el.y + Scl.scl(14), w = el.width - Scl.scl(60), h = el.height - Scl.scl(40);
      Draw.color(C_BG);
      Fill.rect(el.x + el.width / 2, el.y + el.height / 2, el.width, el.height);
      var mx = opts.max != null ? opts.max : 0;
      if(opts.max == null) series.forEach(s => s.values.forEach(v => mx = Math.max(mx, v)));
      if(mx <= 0) mx = 1;
      Draw.color(Color.gray, 0.4);
      Lines.stroke(1);
      for(var gl = 0; gl <= 4; gl++){ var gy = y0 + h * gl / 4; Lines.line(x0, gy, x0 + w, gy); }
      var f = opts.fmt || fmt;
      font.draw(f(mx), x0 - Scl.scl(4), y0 + h + Scl.scl(5), Color.lightGray, 0.65, false, Align.right);
      font.draw("0", x0 - Scl.scl(4), y0 + Scl.scl(5), Color.lightGray, 0.65, false, Align.right);
      font.draw(opts.title, el.x + Scl.scl(8), el.y + el.height - Scl.scl(6), Color.white, 0.8, false, Align.left);
      var lx = el.x + el.width - Scl.scl(8);
      series.slice().reverse().forEach(s => {
        var txt = s.name + " " + (s.values.length ? f(s.values[s.values.length - 1]) : "");
        font.draw(txt, lx, el.y + el.height - Scl.scl(6), s.color, 0.7, false, Align.right);
        lx -= Scl.scl(14 + txt.length * 7);
      });
      Lines.stroke(Scl.scl(2));
      var step = w / (TREND_MAX - 1);
      series.forEach(s => {
        var n = s.values.length;
        if(n < 2) return;
        var off = x0 + step * (TREND_MAX - n);
        Draw.color(s.color);
        for(var i = 1; i < n; i++)
          Lines.line(off + step * (i - 1), y0 + h * Math.min(1, s.values[i - 1] / mx), off + step * i, y0 + h * Math.min(1, s.values[i] / mx));
      });
      Draw.reset();
    }
  });
}

var TREND_COLORS = ["4cd17a", "7aa7ff", "ffb340", "ff5c5c", "c9a3ff", "5ce1e6", "f0e68c", "ff8fd0"].map(c => Color.valueOf(c));
dash.tab_trends = function(t){
  if(trend.length < 2){ t.add("[lightgray]Collecting samples...[]").pad(10); return; }
  var mins = ((trend[trend.length - 1].t - trend[0].t) / 60000).toFixed(1);
  t.add("[lightgray]Last " + mins + " min (kept in memory, up to " + Math.round(TREND_MAX * intervalSec() / 60) + " min at the current scan interval).[]").left().row();
  var w = Math.min(Core.graphics.getWidth() / Scl.scl(1) - 80, 1100);
  t.add(lineChart([{ name: "running", color: C_OK, values: trend.map(s => s.total ? s.active / s.total * 100 : 0) }],
    { title: "Buildings running", max: 100, fmt: v => Math.round(v) + "%" })).width(w).padTop(6).row();
  t.add(lineChart([
    { name: "made", color: C_OK, values: trend.map(s => s.prod) },
    { name: "needed", color: C_STARVED, values: trend.map(s => s.need) }
  ], { title: "Power (per second)" })).width(w).padTop(6).row();
  var lastCap = trend[trend.length - 1].cap;
  if(lastCap > 0)
    t.add(lineChart([{ name: "stored", color: C_NOPOWER, values: trend.map(s => s.stored) }], { title: "Battery", max: lastCap })).width(w).padTop(6).row();
  var last = trend[trend.length - 1].core;
  var top = keys(last).sort((a, b) => last[b] - last[a]).slice(0, 8);
  if(top.length)
    t.add(lineChart(top.map((k, i) => ({ name: k, color: TREND_COLORS[i % TREND_COLORS.length], values: trend.map(s => s.core[k] || 0) })),
      { title: "Core stock (top 8)", height: 220, fmt: v => v >= 1000 ? (v / 1000).toFixed(1) + "k" : "" + Math.round(v) })).width(w).padTop(6).row();
};

// ------------------------------------------------------------------ main loop
var acc = 0, lastMap = null;
Events.run(Trigger.update, () => {
  if(!Vars.state.isGame()){
    if(S.raw != null){ S.raw = null; S.marks = []; S.issues = []; trend = []; rebuildHud(); }
    return;
  }
  var key = histKey();
  if(key != lastMap){ lastMap = key; trend = []; acc = 1e9; }
  acc += Time.delta;
  if(acc < intervalSec() * 60) return;
  acc = 0;
  try{ refresh(); }catch(err){ Log.err("[live-stats] " + err); }
});
Log.info("[live-stats] SCADA monitor loaded (web export " + (setting(SET_EXPORT, false) ? "on" : "off") + ")");
