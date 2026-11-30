import { promises as fs } from "fs";
import path from "path";
import { LIVE_FILE } from "../route";

export const dynamic = "force-dynamic";

// Reads only the tail of the per-sector history file, so memory stays flat as it grows.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = (url.searchParams.get("key") ?? "").replace(/[^A-Za-z0-9_-]/g, "_");
  const n = Math.min(Number(url.searchParams.get("n") ?? 360), 2000);
  if (!key) return Response.json({ ok: false, error: "missing key" });
  const file = path.join(path.dirname(LIVE_FILE), "history", key + ".ndjson");
  let fh;
  try {
    fh = await fs.open(file, "r");
    const { size } = await fh.stat();
    const want = Math.min(size, n * 4096);
    const buf = Buffer.alloc(want);
    await fh.read(buf, 0, want, size - want);
    const lines = buf.toString("utf8").split("\n").filter(Boolean);
    if (want < size) lines.shift(); // first line may be partial
    const rows = lines.slice(-n).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
    return Response.json({ ok: true, rows }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ ok: true, rows: [] });
  } finally {
    await fh?.close();
  }
}
