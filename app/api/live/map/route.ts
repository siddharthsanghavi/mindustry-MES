import { promises as fs } from "fs";
import path from "path";
import { LIVE_FILE } from "../route";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const buf = await fs.readFile(path.join(path.dirname(LIVE_FILE), "map.png"));
    return new Response(new Uint8Array(buf), { headers: { "Content-Type": "image/png", "Cache-Control": "no-store" } });
  } catch {
    return new Response("no map yet", { status: 404 });
  }
}
