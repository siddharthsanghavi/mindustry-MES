# ⚙️ Mindustry Calculator

A high-performance, client-side production calculator and factory optimizer for **Mindustry** (Serpulo & Erekir). Build with precision, and maximize your core's throughput.

![Mindustry Calculator Banner](/public/og-image.png)

## 🚀 Features

* **Real-time Calculation:** Instant production ratios as you type.
* **Visualization:** Interactive charts including Bar charts, Pie charts, and **Sankey diagrams** for material flow.

## 🛠️ Tech Stack

* **Framework:** [Next.js 14/15](https://nextjs.org/) (App Router)
* **State Management:** [Zustand](https://github.com/pmndrs/zustand) (with Persistence)
* **Charts:** [ReactFlow](https://reactflow.dev/) / [D3.js](https://d3js.org/)
* **Styling:** Tailwind CSS
* **SEO:** Configured for high-ranking Mindustry keywords.

## 📦 Installation & Setup

1. **Clone the repository:**
   ```bash
   git clone https://github.com/Duyrep/mindustry-calculator.git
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
## Live MES (fork additions)

Live monitoring of a running Mindustry game: a mod streams factory state out once a second, and the **Live** tab shows the production flow, map, and trends with bottlenecks marked.

- `mod/live-stats/`: Mindustry JS mod (tested on 160.7). Copy it into Mindustry's `mods` folder (Steam: `steamapps/common/Mindustry/saves/mods`) and restart the game. It writes `saves/live/status.json` (1 Hz, including tank/container fill), `map.png` (every 60s) and `history/<sector>.ndjson` (one line per 10s).
- `roadmap/`: planned in-game SCADA dashboard and Ladder PLC block (not shipped; see `roadmap/ROADMAP.md`).
- `app/live`, `app/api/live`, `utils/live.ts`: the **Live** tab:
  - **Flow:** React Flow graph from your real building counts, colored by status. Red edges mean supply is short.
  - **Map:** game map with problem buildings, units and enemies overlaid.
  - **Table:** per-block status bars, item balance (made vs demand), and problem buildings with coordinates. Click a block to see it on the map.
  - **Trends:** power, batteries, uptime, core stock, units, and availability per block type.

Run with `npm run dev` (or `start-live.bat`), then open http://localhost:3000/live. Set `MINDUSTRY_LIVE_FILE` in `.env.local` if your data folder isn't the Steam default.
