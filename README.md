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