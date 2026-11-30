# ⚙️ Mindustry SCADA

A client-side production calculator and flowchart planner for **Mindustry** (Serpulo & Erekir), also packaged as a Windows desktop app.

![Mindustry SCADA Banner](/public/og-image.png)

## 🚀 Features

* **Production calculator:** exact building counts, belts and power for any item or unit.
* **Flowcharts:** interactive production graphs (flow and fixed layouts) and a Sankey diagram.
* **Power generation:** adds the generators (and their fuel chains) needed to power the whole factory.
* **Boosters & ground affinities:** drill boosts, ore/wall/floor bonuses, beacons.
* **Both planets:** Serpulo and Erekir data, including Erekir heat.
* **Desktop app:** a single portable Windows `.exe`, no install needed.

## 🛠️ Tech Stack

* **Framework:** [Next.js 16](https://nextjs.org/) (App Router), React 19
* **Graphs:** [React Flow](https://reactflow.dev/), [D3.js](https://d3js.org/), [dagre](https://github.com/dagrejs/dagre)
* **Styling:** Tailwind CSS
* **Desktop:** [Electron](https://www.electronjs.org/) + electron-builder

## 🖥️ Desktop app (Windows)

```bash
npm run dist:exe
```

Produces `dist/MindustrySCADA-<version>-portable.exe`, a single self-contained executable.

## 📜 Credits & license

* Fork of [Duyrep/mindustry-calculator](https://github.com/Duyrep/mindustry-calculator) by Duyrep. Most of the app is their work.
* The original project has **no license file**, so all rights to it remain with its author, and this fork cannot grant an open-source license for it. A license can only be added once the original author licenses their code.
* See [NOTICE.md](NOTICE.md) for the full license notice.
* Game data and sprites come from [Mindustry](https://github.com/Anuken/Mindustry) by Anuken, licensed under **GPL-3.0**. Mindustry is a trademark of its developer; this project is unofficial and not affiliated with it.

## 📦 Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/siddharthsanghavi/mindustry-MES.git
   ```
2. **Build**
   ```bash
   pnpm run build
   ```
   or
   ```bash
   npm run build
   ```
3. **Start**
   ```bash
   pnpm start
   ```
   or
   ```bash
   npm start
   ```
## Live view (fork additions)

Live monitoring of a running Mindustry game: a mod streams factory state out once a second, and the **Live** tab shows the production flow, map, and trends with bottlenecks marked.

The Live tab reads the game's files through API routes, so it needs the Next.js server (`npm run dev`, `start-live.bat` or `live-app.bat`). The portable exe is a static build without those routes, so its Live tab shows no game data.

- `mod/live-stats/`: Mindustry JS mod (tested on 160.7). Copy it into Mindustry's `mods` folder (Steam: `steamapps/common/Mindustry/saves/mods`) and restart the game. It writes `saves/live/status.json` (1 Hz, including tank/container fill), `map.png` (every 60s) and `history/<sector>.ndjson` (one line per 10s).
- `roadmap/`: planned in-game SCADA dashboard and Ladder PLC block (not shipped; see `roadmap/ROADMAP.md`).
- `app/live`, `app/api/live`, `utils/live.ts`: the **Live** tab:
  - **Flow:** React Flow graph from your real building counts, colored by status. Red edges mean supply is short.
  - **Map:** game map with problem buildings, units and enemies overlaid.
  - **Table:** per-block status bars, item balance (made vs demand), and problem buildings with coordinates. Click a block to see it on the map.
  - **Trends:** power, batteries, uptime, core stock, units, and availability per block type.

Run with `npm run dev` (or `start-live.bat`), then open http://localhost:3000/live. Set `MINDUSTRY_LIVE_FILE` in `.env.local` if your data folder isn't the Steam default.
