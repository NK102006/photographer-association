// Runs a private PostgreSQL cluster for development in .localdb/, separate from any
// PostgreSQL service already installed on this computer.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pgTool } from "./pg-bin.mjs";

const root = path.resolve(import.meta.dirname, "..");
const dataDir = path.join(root, ".localdb");
const envFile = path.join(root, ".env");
const PORT = process.env.LOCAL_DB_PORT ?? "5434";
const USER = "kpa";

function run(tool, args, env = {}) {
  // The server must not inherit any of our pipes, or callers wait for it forever.
  const result = spawnSync(pgTool(tool), args, {
    stdio: tool === "pg_ctl" ? "ignore" : ["ignore", "ignore", "inherit"],
    env: { ...process.env, ...env },
  });
  if (result.error) {
    console.error(`Could not run ${tool}. Install PostgreSQL 15+ or set PG_BIN to its bin folder.`);
    process.exit(1);
  }
  return result.status;
}

const isRunning = () => run("pg_ctl", ["-D", dataDir, "status"]) === 0;

function start() {
  if (isRunning()) return console.log("Local database is already running.");
  const status = run("pg_ctl", [
    "-D", dataDir, "-w", "-l", path.join(dataDir, "server.log"),
    "-o", `-p ${PORT} -c listen_addresses=127.0.0.1`, "start",
  ]);
  if (status !== 0) {
    console.error("The database did not start. See .localdb/server.log");
    process.exit(1);
  }
  console.log(`Local database started on port ${PORT}.`);
}

function setup() {
  if (existsSync(dataDir)) {
    if (!existsSync(envFile)) {
      console.error(".localdb exists but .env is missing, so the database password is unknown.");
      process.exit(1);
    }
    return start();
  }
  if (existsSync(envFile) && /^DATABASE_URL=./m.test(readFileSync(envFile, "utf8"))) {
    console.log(".env already has a DATABASE_URL, so no local database was created.");
    return;
  }
  const password = randomBytes(24).toString("hex");
  const passwordFile = path.join(root, ".env.pgpass.tmp");
  writeFileSync(passwordFile, password, { mode: 0o600 });
  try {
    const status = run("initdb", [
      "-D", dataDir, "-U", USER, "--auth=scram-sha-256", `--pwfile=${passwordFile}`,
      "--encoding=UTF8", "--locale=C",
    ]);
    if (status !== 0) process.exit(1);
  } finally {
    rmSync(passwordFile, { force: true });
  }
  const url = (db) => `postgres://${USER}:${password}@127.0.0.1:${PORT}/${db}`;
  writeFileSync(
    envFile,
    `DATABASE_URL=${url("kpa")}\nTEST_DATABASE_URL=${url("kpa_test")}\nTRUST_PROXY=false\n`,
    { mode: 0o600 },
  );
  start();
  for (const db of ["kpa", "kpa_test"]) {
    run("createdb", ["-h", "127.0.0.1", "-p", PORT, "-U", USER, db], { PGPASSWORD: password });
  }
  console.log("Local database created and .env written.");
}

const command = process.argv[2];
if (command === "setup") setup();
else if (command === "start") start();
else if (command === "stop") run("pg_ctl", ["-D", dataDir, "-m", "fast", "stop"]);
else console.log("Usage: node scripts/local-db.mjs setup|start|stop");
