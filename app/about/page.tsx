import { MindustryIcon } from "@/components/icons";
import Link from "next/link";

export default function About() {
  return (
    <div className="flex flex-col gap-3">
      <p>
        <b>Mindustry SCADA</b>: a production calculator and flowchart planner
        for Mindustry.
      </p>
      <Link
        href="https://github.com/siddharthsanghavi/mindustry-MES"
        className="flex w-max items-center gap-1"
      >
        <MindustryIcon className="text-3xl">&#xf300;</MindustryIcon>
        <p className="text-primary">Github</p>
      </Link>
      <div className="flex flex-col gap-1 text-sm opacity-80">
        <p>
          Based on{" "}
          <Link
            href="https://github.com/Duyrep/mindustry-calculator"
            className="text-primary"
          >
            Mindustry Calculator
          </Link>{" "}
          by Duyrep.{" "}
          <Link href="https://discord.gg/h8azEfwpe7" className="text-primary">
            Original project&apos;s Discord
          </Link>
        </p>
        <p>
          Game data and sprites from{" "}
          <Link href="https://github.com/Anuken/Mindustry" className="text-primary">
            Mindustry
          </Link>{" "}
          by Anuken (GPL-3.0). Unofficial; not affiliated with Mindustry.
        </p>
      </div>
    </div>
  );
}
