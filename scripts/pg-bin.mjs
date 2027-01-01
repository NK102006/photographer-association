import { existsSync, readdirSync } from "node:fs";
import path from "node:path";

/** The folder of the PostgreSQL programs, or "" when they are to be found through PATH. */
function binDir() {
  if (process.env.PG_BIN) return process.env.PG_BIN;
  const base = "C:/Program Files/PostgreSQL";
  if (process.platform === "win32" && existsSync(base)) {
    const newest = readdirSync(base)
      .filter((v) => existsSync(path.join(base, v, "bin", "initdb.exe")))
      .sort((a, b) => Number(b) - Number(a))[0];
    if (newest) return path.join(base, newest, "bin");
  }
  return "";
}

/** @param {string} tool for example "pg_dump" */
export const pgTool = (tool) => path.join(binDir(), tool + (process.platform === "win32" ? ".exe" : ""));
