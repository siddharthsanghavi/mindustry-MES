// Live Stats Exporter: dumps factory state to <dataDir>/live/status.json once per second.
var outFile = Vars.dataDirectory.child("live/status.json");
var tmpFile = Vars.dataDirectory.child("live/status.tmp");
var SKIP = ["conveyor", "titanium-conveyor", "plastanium-conveyor", "armored-conveyor", "junction",
  "router", "distributor", "sorter", "inverted-sorter", "overflow-gate", "underflow-gate", "bridge-conveyor",
  "phase-conveyor", "conduit", "pulse-conduit", "plated-conduit", "liquid-router", "bridge-conduit",
  "phase-conduit", "liquid-junction", "power-node", "power-node-large", "surge-tower", "diode",
  "copper-wall", "copper-wall-large", "titanium-wall", "titanium-wall-large", "plastanium-wall",
  "plastanium-wall-large", "thorium-wall", "thorium-wall-large", "phase-wall", "phase-wall-large",
  "surge-wall", "surge-wall-large", "door", "door-large", "scrap-wall", "scrap-wall-large",
  "scrap-wall-huge", "scrap-wall-gigantic", "mass-driver", "duct", "duct-router", "duct-bridge",
  "armored-duct", "overflow-duct", "underflow-duct", "reinforced-conduit", "beam-node", "beam-tower"];
// Storage blocks reported individually with their contents
var ITEM_STORE = { "container": 1, "vault": 1, "reinforced-container": 1, "reinforced-vault": 1 };
var LIQUID_STORE = { "liquid-container": 1, "liquid-tank": 1, "reinforced-liquid-container": 1, "reinforced-liquid-tank": 1 };
var skip = {};
SKIP.forEach(n => skip[n] = true);

function str(s){ return s == null ? null : String(s); }
function num(n, d){ var p = Math.pow(10, d || 2); return Math.round(Number(n) * p) / p; }

function blockMeta(block){
  var inputs = [], liquidsIn = [], outputs = [];
  var power = 0;
  try{
    block.consumers.forEach(c => {
      if(c.items) c.items.forEach(st => inputs.push({ item: str(st.item.name), amount: st.amount }));
      if(c.liquid) liquidsIn.push({ liquid: str(c.liquid.name), perSec: num(c.amount * 60) });
      if(c.usage !== undefined && c.usage > 0) power = num(c.usage * 60);
    });
  }catch(e){}
  try{
    if(block.outputItems) block.outputItems.forEach(st => outputs.push({ item: str(st.item.name), amount: st.amount }));
    else if(block.outputItem) outputs.push({ item: str(block.outputItem.item.name), amount: block.outputItem.amount });
  }catch(e){}
  try{ if(block.outputLiquid) outputs.push({ liquid: str(block.outputLiquid.liquid.name), perSec: num(block.outputLiquid.amount * 60) }); }catch(e){}
  var itemDur = null;
  try{ if(block.itemDuration) itemDur = num(block.itemDuration / 60, 3); }catch(e){}
  var craftTime = null;
  try{ if(block.craftTime) craftTime = num(block.craftTime / 60, 3); }catch(e){}
  return { category: str(block.category.name()), size: block.size, inputs: inputs, liquidsIn: liquidsIn,
    outputs: outputs, powerUse: power, craftTimeSec: craftTime, itemDurationSec: itemDur };
}

function snapshot(){
  if(!Vars.state.isGame() || Vars.player == null) return;
  var team = Vars.player.team();
  var data = team.data();
  var blocks = {};
  var problems = [];
  var graphs = {};
  var storage = [];

  data.buildings.each(b => {
    var name = str(b.block.name);
    if((ITEM_STORE[name] || LIQUID_STORE[name]) && storage.length < 400){
      try{
        var s = { block: name, x: b.tileX(), y: b.tileY() };
        if(ITEM_STORE[name]){
          s.kind = "item";
          s.cap = b.block.itemCapacity; // per item type
          // containers touching the core share its storage; report the link, not a copy of core items
          if(b.linkedCore != null) s.linked = true;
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
        storage.push(s);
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
      // actual drill speed (accounts for ore count, hardness, water boost, warmup)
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

    if(st != "active" && problems.length < 400){
      var p = { block: name, x: b.tileX(), y: b.tileY(), status: st, eff: num(b.efficiency) };
      if(b.items != null && b.items.total() > 0){
        var inv = {};
        b.items.each((item, amt) => { inv[str(item.name)] = amt; });
        p.items = inv;
      }
      if(needsPower) p.power = num(b.power.status);
      problems.push(p);
    }
  });

  var core = team.core();
  var coreItems = {};
  var coreCap = 0;
  if(core != null){
    coreCap = core.storageCapacity;
    Vars.content.items().each(it => {
      var a = core.items.get(it);
      if(a > 0) coreItems[str(it.name)] = a;
    });
  }

  var list = [];
  for(var k in blocks){
    var e = blocks[k]; e.avgEff = num(e.effSum / e.count, 3); delete e.effSum;
    if(e.drillRates) for(var r1 in e.drillRates) e.drillRates[r1] = num(e.drillRates[r1], 3);
    if(e.pumpRates) for(var r2 in e.pumpRates) e.pumpRates[r2] = num(e.pumpRates[r2], 2);
    list.push(e);
  }
  var glist = [];
  for(var k in graphs) glist.push(graphs[k]);

  // ---- Units ----
  var units = [], unitTypes = {}, enemyTypes = {}, enemyCount = 0, nearest = null, enemyPos = [];
  Groups.unit.each(u => {
    if(u.dead) return;
    var tn = str(u.type.name);
    var hp = u.maxHealth > 0 ? u.health / u.maxHealth : 1;
    if(u.team == team){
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
      var e2 = enemyTypes[tn] || (enemyTypes[tn] = { type: tn, count: 0 });
      e2.count++;
      if(enemyPos.length < 300) enemyPos.push([u.tileX(), u.tileY(), tn]);
      if(core != null){
        var d = u.dst(core) / 8;
        if(nearest == null || d < nearest.dist) nearest = { type: tn, x: u.tileX(), y: u.tileY(), dist: num(d, 0), hp: num(hp) };
      }
    }
  });
  var utypes = [], etypes = [];
  for(var k1 in unitTypes) utypes.push(unitTypes[k1]);
  for(var k2 in enemyTypes) etypes.push(enemyTypes[k2]);

  var out = {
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
  };
  tmpFile.writeString(JSON.stringify(out), false);
  tmpFile.moveTo(outFile);

  tickCount++;
  if(tickCount % 10 == 0) appendHistory(out, glist);
}

// ---- Map image (rewritten every 60s or when the map changes) ----
var mapVersion = 0, lastMapKey = null, tickCount = 0;
function histKey(){
  var k = Vars.state.rules.sector != null ? (str(Vars.state.rules.sector.planet.name) + "-" + Vars.state.rules.sector.id) : str(Vars.state.map.name());
  return k.replace(/[^A-Za-z0-9_-]/g, "_");
}
function writeMap(){
  var pix = MapIO.generatePreview(Vars.world.tiles);
  var tmp = Vars.dataDirectory.child("live/map.tmp.png");
  PixmapIO.writePng(tmp, pix);
  pix.dispose();
  tmp.moveTo(Vars.dataDirectory.child("live/map.png"));
  mapVersion++;
}

// ---- History: one compact line per 10s, one file per sector ----
function appendHistory(out, glist){
  var prod = 0, need = 0, stored = 0, cap = 0;
  glist.forEach(g => { prod += g.producedPerSec; need += g.neededPerSec; stored += g.batteryStored; cap += g.batteryCapacity; });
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

var acc = 0;
Events.run(Trigger.update, () => {
  acc += Time.delta;
  if(acc < 60) return;
  acc = 0;
  try{ snapshot(); }catch(err){ Log.err("[live-stats] " + err); }
  try{
    var key = histKey();
    if(Vars.state.isGame() && (key != lastMapKey || tickCount % 60 == 1)){ lastMapKey = key; writeMap(); }
  }catch(err){ Log.err("[live-stats] map: " + err); }
});
Log.info("[live-stats] exporter loaded -> " + outFile.absolutePath());
