// Ladder PLC for Mindustry (JS mod, v146+)
// One rung per line. '//' starts a comment. Instructions (Allen-Bradley style):
//   XIC a        examine if closed (contact passes power if a is true)
//   XIO a        examine if open   (passes power if a is false)
//   BST/NXB/BND  branch start / next branch / branch end (parallel paths = OR)
//   ONS Bn       one-shot: passes power only on the scan the rung goes true
//   GRT x y | LES x y | EQU x y | NEQ x y | GEQ x y | LEQ x y   compare contacts
//   OTE a        output energize       OTL a / OTU a   latch / unlatch
//   TON Tn sec   on-delay timer        TOF Tn sec      off-delay timer
//   CTU Cn n     up counter            RES Tn|Cn       reset timer/counter
// Addresses:
//   In   input from linked building n (switch state / enabled)
//   Qn   output to linked building n (sets its enabled state each scan)
//   Bn   internal bit     Tn.DN Tn.TT Tn.ACC    Cn.DN Cn.ACC
//   In:sensor  numeric sensor on link n, e.g. I2:totalItems, I3:totalPower, I1:health
//   numbers are literals

var DEFAULT_PROG = [
    "// Seal-in start/stop: I1 = start switch, I2 = stop switch, Q3 = machine",
    "BST XIC I1 NXB XIC Q3 BND XIO I2 OTE Q3",
    "// Run 5s after Q3 is on, then turn on Q4",
    "XIC Q3 TON T1 5",
    "XIC T1.DN OTE Q4"
].join("\n");

var MAX_LINKS = 32;
var S = {}; // runtime state keyed by building id

function state(b) {
    var s = S[b.id];
    if (!s) {
        s = S[b.id] = {
            prog: DEFAULT_PROG, rungs: [], err: null,
            links: [],          // absolute tile positions (Point2 packed)
            Q: {}, B: {}, T: {}, C: {}, O: {},
            trace: [], dirty: true
        };
    }
    return s;
}

// Clear before a map loads (ResetEvent). WorldLoadEvent fires after buildings are read, which wiped programs and links.
Events.on(ResetEvent, () => { for (var k in S) delete S[k]; });

// ---------- compiler ----------
var ARGS = {
    XIC: 1, XIO: 1, OTE: 1, OTL: 1, OTU: 1, ONS: 1, RES: 1,
    BST: 0, NXB: 0, BND: 0,
    TON: 2, TOF: 2, CTU: 2,
    GRT: 2, LES: 2, EQU: 2, NEQ: 2, GEQ: 2, LEQ: 2
};

function compile(src) {
    var rungs = [];
    var lines = src.split("\n");
    for (var ln = 0; ln < lines.length; ln++) {
        var line = lines[ln];
        var c = line.indexOf("//");
        var comment = c >= 0 ? line.substring(c + 2).trim() : null;
        if (c >= 0) line = line.substring(0, c);
        var tok = line.trim().split(/\s+/).filter(t => t.length > 0);
        if (tok.length == 0) {
            if (comment) rungs.push({ comment: comment, ins: [] });
            continue;
        }
        var ins = [];
        var depth = 0;
        for (var i = 0; i < tok.length;) {
            var op = tok[i].toUpperCase();
            var n = ARGS[op];
            if (n === undefined) throw "Line " + (ln + 1) + ": unknown instruction '" + tok[i] + "'";
            var a = tok.slice(i + 1, i + 1 + n);
            if (a.length < n) throw "Line " + (ln + 1) + ": " + op + " needs " + n + " operand(s)";
            if (op == "BST") depth++;
            if (op == "NXB" && depth == 0) throw "Line " + (ln + 1) + ": NXB outside branch";
            if (op == "BND") { if (depth == 0) throw "Line " + (ln + 1) + ": BND without BST"; depth--; }
            ins.push({ op: op, a: a.map(x => x.toUpperCase()), raw: a });
            i += 1 + n;
        }
        if (depth != 0) throw "Line " + (ln + 1) + ": unclosed branch (BST without BND)";
        rungs.push({ comment: comment, ins: ins });
    }
    return rungs;
}

// ---------- runtime ----------
function linkBuild(s, n) {
    var p = s.links[n - 1];
    if (p === undefined) return null;
    var t = Vars.world.tile(Point2.x(p), Point2.y(p));
    return t == null ? null : t.build;
}

function timer(s, name) { return s.T[name] || (s.T[name] = { acc: 0, pre: 0, dn: false, tt: false, en: false }); }
function counter(s, name) { return s.C[name] || (s.C[name] = { acc: 0, pre: 0, dn: false, last: false }); }

function readBit(s, a) {
    var t0 = a.charAt(0);
    var dot = a.indexOf(".");
    if (dot > 0) {
        var base = a.substring(0, dot), f = a.substring(dot + 1);
        if (t0 == "T") { var t = timer(s, base); return f == "DN" ? t.dn : f == "TT" ? t.tt : f == "EN" ? t.en : false; }
        if (t0 == "C") { var c = counter(s, base); return f == "DN" ? c.dn : false; }
        return false;
    }
    if (t0 == "I") {
        var b = linkBuild(s, parseInt(a.substring(1)));
        if (b == null) return false;
        return b.sense(LAccess.enabled) != 0;
    }
    if (t0 == "Q") return !!s.Q[a];
    if (t0 == "B") return !!s.B[a];
    return false;
}

function readNum(s, a, raw) {
    var num = parseFloat(raw);
    if (!isNaN(num)) return num;
    var colon = a.indexOf(":");
    if (colon > 0 && a.charAt(0) == "I") {
        var b = linkBuild(s, parseInt(a.substring(1, colon)));
        var sensorName = raw.substring(colon + 1);
        var acc = LAccess[sensorName];
        if (b == null || acc == null) return 0;
        var v = b.sense(acc);
        return isNaN(v) ? 0 : v;
    }
    var dot = a.indexOf(".");
    if (dot > 0 && a.substring(dot + 1) == "ACC") {
        var base = a.substring(0, dot);
        return a.charAt(0) == "T" ? timer(s, base).acc : counter(s, base).acc;
    }
    return readBit(s, a) ? 1 : 0;
}

function writeBit(s, a, v) {
    var t0 = a.charAt(0);
    if (t0 == "Q") s.Q[a] = v;
    else if (t0 == "B") s.B[a] = v;
}

function scan(s, dt) {
    for (var r = 0; r < s.rungs.length; r++) {
        var ins = s.rungs[r].ins;
        var tr = s.trace[r] || (s.trace[r] = []);
        var p = true;
        var stack = [];
        for (var i = 0; i < ins.length; i++) {
            var it = ins[i], a = it.a;
            switch (it.op) {
                case "XIC": p = p && readBit(s, a[0]); break;
                case "XIO": p = p && !readBit(s, a[0]); break;
                case "BST": stack.push({ start: p, acc: false }); break;
                case "NXB": { var top = stack[stack.length - 1]; top.acc = top.acc || p; p = top.start; break; }
                case "BND": { var top = stack.pop(); p = top.acc || p; break; }
                case "ONS": { var prev = !!s.O[a[0]]; s.O[a[0]] = p; p = p && !prev; break; }
                case "GRT": p = p && readNum(s, a[0], it.raw[0]) > readNum(s, a[1], it.raw[1]); break;
                case "LES": p = p && readNum(s, a[0], it.raw[0]) < readNum(s, a[1], it.raw[1]); break;
                case "GEQ": p = p && readNum(s, a[0], it.raw[0]) >= readNum(s, a[1], it.raw[1]); break;
                case "LEQ": p = p && readNum(s, a[0], it.raw[0]) <= readNum(s, a[1], it.raw[1]); break;
                case "EQU": p = p && readNum(s, a[0], it.raw[0]) == readNum(s, a[1], it.raw[1]); break;
                case "NEQ": p = p && readNum(s, a[0], it.raw[0]) != readNum(s, a[1], it.raw[1]); break;
                case "OTE": writeBit(s, a[0], p); break;
                case "OTL": if (p) writeBit(s, a[0], true); break;
                case "OTU": if (p) writeBit(s, a[0], false); break;
                case "TON": {
                    var t = timer(s, a[0]); t.pre = parseFloat(a[1]) || 0; t.en = p;
                    if (p) { t.acc = Math.min(t.pre, t.acc + dt); } else { t.acc = 0; }
                    t.dn = p && t.acc >= t.pre; t.tt = p && !t.dn;
                    break;
                }
                case "TOF": {
                    var t = timer(s, a[0]); t.pre = parseFloat(a[1]) || 0; t.en = p;
                    if (p) { t.acc = 0; t.dn = true; t.tt = false; }
                    else if (t.dn) { t.acc = Math.min(t.pre, t.acc + dt); t.tt = t.acc < t.pre; if (!t.tt) t.dn = false; }
                    break;
                }
                case "CTU": {
                    var c = counter(s, a[0]); c.pre = parseFloat(a[1]) || 0;
                    if (p && !c.last) c.acc++;
                    c.last = p; c.dn = c.acc >= c.pre;
                    break;
                }
                case "RES": if (p) {
                    if (a[0].charAt(0) == "T") { var t = timer(s, a[0]); t.acc = 0; t.dn = false; t.tt = false; }
                    else { var c = counter(s, a[0]); c.acc = 0; c.dn = false; }
                } break;
            }
            tr[i] = p;
        }
    }
    // write output image to linked buildings
    for (var n = 1; n <= s.links.length; n++) {
        var key = "Q" + n;
        if (s.Q[key] === undefined) continue;
        var b = linkBuild(s, n);
        if (b != null) b.control(LAccess.enabled, s.Q[key] ? 1 : 0, 0, 0, 0);
    }
}

function setProgram(s, src) {
    s.prog = src;
    try { s.rungs = compile(src); s.err = null; }
    catch (e) { s.rungs = []; s.err = "" + e; }
    s.trace = []; s.Q = {}; s.B = {}; s.T = {}; s.C = {}; s.O = {};
}

// ---------- UI ----------
// Colors an instruction label by its live trace. A function so each label captures its own r/i
// (Rhino's var/var in loops does not reliably create a new binding per iteration).
function traceLabel(lbl, s, rr, idx, it) {
    var isBranch = it.op == "BST" || it.op == "NXB" || it.op == "BND";
    lbl.update(run(() => {
        var tr = s.trace[rr];
        lbl.setColor(isBranch ? Color.gray : (tr && tr[idx]) ? Color.lime : Color.white);
    }));
}
function opText(it) { return it.op + (it.raw.length ? " " + it.raw.join(" ") : ""); }

function showEditor(build) {
    var s = state(build);
    var dialog = new BaseDialog("Ladder PLC");
    var area;
    dialog.cont.table(cons(t => {
        t.add("Program  (one rung per line)").left().row();
        area = t.area(s.prog, cons(v => {})).size(560, 420).get();
        area.setStyle(Styles.areaField || area.getStyle());
    })).top();
    var view = new Table();
    var rebuild = () => {
        view.clear();
        view.defaults().left();
        if (s.err) { view.add("[scarlet]" + s.err).wrap().width(520).row(); return; }
        view.add("[lightgray]Links: " + s.links.length + "  (tap buildings while configuring to link I/Q points)").row();
        for (var r = 0; r < s.rungs.length; r++) {
            var rung = s.rungs[r];
            var row = new Table();
            row.left();
            if (rung.comment) row.add("[gray]// " + rung.comment).left().padRight(8);
            for (var i = 0; i < rung.ins.length; i++) {
                traceLabel(row.add(opText(rung.ins[i])).padRight(6).get(), s, r, i, rung.ins[i]);
            }
            view.add(row).left().padTop(2).row();
        }
    };
    rebuild();
    dialog.cont.pane(view).size(560, 420).padLeft(10).top();
    dialog.buttons.button("Apply", Icon.ok, run(() => {
        build.configure(area.getText());
        Core.app.post(run(rebuild));
    })).size(160, 54);
    dialog.addCloseButton();
    dialog.show();
}

// ---------- block ----------
var plc = extend(Block, "ladder-plc", {
    setStats() {
        this.super$setStats();
        this.stats.add(Stat.linkRange, "Unlimited (same map)");
    }
});
plc.requirements = ItemStack.with(Items.copper, 120, Items.lead, 60, Items.silicon, 60, Items.graphite, 30);
plc.category = Category.logic;
plc.buildVisibility = BuildVisibility.shown;
plc.alwaysUnlocked = true; // not in the tech tree, so unlock it or it is hidden in campaign
plc.size = 2;
plc.health = 200;
plc.solid = true;
plc.update = true;
plc.configurable = true;
plc.destructible = true;
plc.group = BlockGroup.logic;
plc.consumePower(0.5);

plc.config(java.lang.String, (b, v) => { setProgram(state(b), v); });
plc.config(java.lang.Integer, (b, pos) => {
    pos = Number(pos);
    var s = state(b);
    var i = s.links.indexOf(pos);
    if (i >= 0) s.links.splice(i, 1);
    else if (s.links.length < MAX_LINKS) s.links.push(pos);
});

plc.buildType = () => extend(Building, {
    updateTile() {
        var s = state(this);
        if (s.dirty) { setProgram(s, s.prog); s.dirty = false; }
        if (this.efficiency <= 0 || s.err) return;
        scan(s, Time.delta / 60);
    },
    buildConfiguration(table) {
        var self = this;
        table.button(Icon.pencil, Styles.cleari, run(() => showEditor(self))).size(40);
    },
    onConfigureBuildTapped(other) {
        if (other == this) return true; // deselect
        if (other.block == plc) return false;
        this.configure(java.lang.Integer.valueOf(other.pos()));
        return false;
    },
    drawConfigure() {
        this.super$drawConfigure();
        var s = state(this);
        for (var n = 1; n <= s.links.length; n++) {
            var b = linkBuild(s, n);
            if (b == null) continue;
            var on = !!s.Q["Q" + n];
            Drawf.square(b.x, b.y, b.block.size * Vars.tilesize / 2 + 1, on ? Pal.accent : Pal.place);
            Drawf.dashLine(Pal.place, this.x, this.y, b.x, b.y);
            Fonts.outline.draw("I/Q" + n, b.x, b.y + b.block.size * 4 + 4, Color.white, 0.25, false, Align.center);
        }
    },
    config() { return state(this).prog; },
    write(w) {
        this.super$write(w);
        var s = state(this);
        w.b(1);
        w.str(s.prog);
        w.s(s.links.length);
        for (var i = 0; i < s.links.length; i++) w.i(s.links[i]);
    },
    read(r, revision) {
        this.super$read(r, revision);
        var s = state(this);
        r.b();
        s.prog = r.str();
        var n = r.s();
        s.links = [];
        for (var i = 0; i < n; i++) s.links.push(r.i());
        s.dirty = true;
    }
});
