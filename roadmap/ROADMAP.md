# Roadmap: in-game SCADA and Ladder PLC

Not shipped. The live mod (`mod/live-stats`) stays a plain exporter for the web Live view.
Prototype code lives in `roadmap/prototypes/` and does **not** load in the game yet.

## 1. In-game SCADA monitor (`prototypes/live-stats-ingame`)

Goal: everything the web Live view shows, inside Mindustry, at lower CPU cost.

| Feature | Prototype status |
| --- | --- |
| Problem overlay on the map (starved/backed-up/no-power/full outlines, andon flashing, on-screen culling) | written |
| HUD panel: factory % running, top 5 issues, click to pan camera | written |
| Dashboard dialog: Issues, Flow (custom-drawn layered flowchart), Buildings, Items + core rates, Storage, Power, Trends (in-memory line charts) | written |
| Analysis ported from `utils/live.ts` (graph, `explainStarved`, issues, liquids never routed to core) | written |
| Scan every N s (setting, default 2), block metadata cached, file export/map PNG/history off by default | written |
| Loads in game without crashing | **not done** |

### Blocking work
- Wrap every arrow callback passed to a Java method with the game's helpers (`cons`, `run`, `boolf`, `boolp`, `floatp`, `prov`). Rhino can't choose between overloads such as `Group.fill(Cons | DrawRect)` and `Table.table(Cons | Drawable)`, which crashed startup. About 15 call sites remain (HUD buttons, `checked`, `table`, `shown`, settings callbacks).
- Don't call methods that share a name with a public field (`Element.visible` → set `visibility` instead).
- Test pass in game: settings page, HUD, each dashboard tab, overlay at large zoom, a save with 1k+ buildings (frame time).

### Later
- Clicking a flowchart node to filter tables or highlight it on the map.
- Exporting trend history to disk when web export is on.
- Retire the web Live view or keep it as an optional remote screen.

## 2. Ladder PLC block (`prototypes/ladder-plc`)

Goal: a 2x2 logic block programmed in relay ladder logic (XIC, XIO, branches, OTE/OTL/OTU, TON/TOF, CTU, RES, ONS, compares, sensor reads) that drives linked buildings' enabled state.

Reviewed and fixed in the prototype:
- Programs and links survive save/load (state cleared on `ResetEvent`, not `WorldLoadEvent`).
- Links can be removed (Java `Integer` converted to a number before `indexOf`).
- `alwaysUnlocked` so it appears in campaign.
- `var` instead of Rhino `const`/`let` in loops.
- The compiler and scan pass 13 logic tests in Node with game objects stubbed.

Still to do:
- Load and test in game: build menu, editor dialog, linking, live rung highlighting, multiplayer config sync.
- Decide on fail-safe behaviour. Today, unpowered or errored PLCs stop driving outputs and the game re-enables those buildings after its timeout.
- Ship as its own mod or inside the SCADA mod, but not both.
