// Static export for the desktop exe. API routes (the Live view's /api/live*) need a server and
// can't be exported, so set app/api aside for the build and always restore it.
import { execSync } from "node:child_process";
import { existsSync, renameSync, rmSync } from "node:fs";

const api = "app/api", parked = ".api-parked";
if (existsSync(parked)) throw new Error(`${parked} exists from an interrupted build; move it back to ${api} first.`);
const hasApi = existsSync(api);
if (hasApi) renameSync(api, parked);
// generated route types from `next dev` still reference app/api and fail the type check
rmSync(".next/dev/types", { recursive: true, force: true });
try {
  execSync("next build", { stdio: "inherit", env: { ...process.env, ELECTRON_BUILD: "1" } });
} finally {
  if (hasApi) renameSync(parked, api);
}
