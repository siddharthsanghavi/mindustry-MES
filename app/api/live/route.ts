import { promises as fs } from "fs";
import path from "path";

export const dynamic = "force-dynamic";

// Where the live-stats mod writes. Override with MINDUSTRY_LIVE_FILE in .env.local
export const LIVE_FILE =
  process.env.MINDUSTRY_LIVE_FILE ??
  path.join(
    "C:\\Program Files (x86)\\Steam\\steamapps\\common\\Mindustry\\saves",
    "live",
    "status.json"
  );

export async function GET() {
  try {
    const [text, stat] = await Promise.all([
      fs.readFile(LIVE_FILE, "utf8"),
      fs.stat(LIVE_FILE),
    ]);
    const raw = JSON.parse(text);
    return Response.json(
      { ok: true, age: (Date.now() - stat.mtimeMs) / 1000, raw },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    return Response.json(
      {
        ok: false,
        error: `No live data at ${LIVE_FILE}. Start Mindustry with the live-stats mod and load a sector. (${(e as Error).message})`,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  }
}
