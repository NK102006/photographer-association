// Copies the database and the portfolio photos to backups/ on this computer:
//   npm run backup
//   npm run backup -- restore-photos      puts back copied photos that the database lists and the storage lacks
// The copies hold every member's personal data, so keep them as private as the site itself.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pgTool } from "./pg-bin.mjs";

if (existsSync(".env")) process.loadEnvFile(".env");
const photosDir = path.resolve("backups/photos");

function dumpDatabase() {
  const url = new URL(process.env.DATABASE_URL ?? "");
  const mode = url.searchParams.get("sslmode");
  const file = path.resolve("backups", `database-${new Date().toISOString().slice(0, 19).replace(/:/g, "-")}.dump`);
  // Logins and login limits are of no use later.
  const result = spawnSync(pgTool("pg_dump"), [
    "--format=custom", "--no-owner", "--no-privileges", "--exclude-table-data=sessions", "--exclude-table-data=rate_limits",
    `--file=${file}`,
  ], {
    stdio: ["ignore", "inherit", "inherit"],
    // Not as arguments, which other programs on the computer could read.
    env: {
      ...process.env, PGHOST: url.hostname, PGPORT: url.port || "5432", PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
      ...(mode && { PGSSLMODE: mode }), ...(mode === "verify-full" && { PGSSLROOTCERT: process.env.PGSSLROOTCERT ?? "system" }),
    },
  });
  if (result.error || result.status !== 0) {
    throw new Error("pg_dump failed. It must be at least as new as the database server; set PG_BIN to choose another one.");
  }
  console.log(`Database: ${file}`);
}

async function main() {
  mkdirSync(photosDir, { recursive: true });
  const { storage } = await import("../src/lib/storage");
  const { pool } = await import("../src/db");
  try {
    // Only photos the database knows: older copies can hold photos that were deleted since.
    const { rows } = await pool.query<{ id: string }>("select id from portfolio where kind = 'photo'");
    const names = rows.flatMap(({ id }) => [`${id}-large.webp`, `${id}-small.webp`]);
    if (process.argv[2] === "restore-photos") {
      let restored = 0;
      for (const name of names) {
        if (!existsSync(path.join(photosDir, name)) || await storage().get(name)) continue;
        await storage().put(name, readFileSync(path.join(photosDir, name)));
        restored++;
      }
      console.log(`Photo files put back: ${restored}`);
      return;
    }
    dumpDatabase();
    let copied = 0;
    let absent = 0;
    for (const name of names) {
      const target = path.join(photosDir, name);
      if (existsSync(target)) continue;
      const photo = await storage().get(name);
      if (photo) {
        // Renamed at the end, so an interrupted copy is not mistaken for a complete one.
        writeFileSync(`${target}.part`, photo);
        renameSync(`${target}.part`, target);
        copied++;
      } else absent++;
    }
    console.log(`Photos: ${photosDir} (${copied} new files${absent ? `, ${absent} MISSING in the photo storage` : ""})`);
    if (absent) process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
