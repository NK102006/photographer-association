import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeEach, expect, it } from "vitest";
import { sessions } from "@/db/schema";
import { deleteMember } from "@/services/members";
import { addPhoto, addVideo, getPortfolio, removeItem } from "@/services/portfolio";
import { pgTool } from "../scripts/pg-bin.mjs";
import { db, resetDb, seedUser, storedFiles, UPLOADS } from "./support/db";

// Runs in an empty folder, so it neither reads .env nor writes to the project's own backups/.
let folder: string;
beforeEach(async () => { await resetDb(); folder = mkdtempSync(path.join(tmpdir(), "kpa-backup-test-")); });
afterEach(() => { rmSync(folder, { recursive: true, force: true }); });
afterAll(resetDb);

const ready = { large: Buffer.from("large"), small: Buffer.from("small"), width: 4, height: 3 };
function backup(...args: string[]) {
  const result = spawnSync(process.execPath, [path.resolve("node_modules/tsx/dist/cli.mjs"), path.resolve("scripts/backup.ts"), ...args], {
    cwd: folder, encoding: "utf8", env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL, STORAGE_DIR: UPLOADS, S3_BUCKET: "" },
  });
  return { status: result.status, text: result.stdout + result.stderr };
}
const copies = () => readdirSync(path.join(folder, "backups/photos")).sort();

it("copies the database without logins, and new photos only once", { timeout: 60_000 }, async () => {
  const user = await seedUser({ fullName: "Backup Person" });
  await db.insert(sessions).values({ userId: user.id, tokenHash: "session-token-hash", expiresAt: new Date(Date.now() + 1000) });
  await addPhoto(user.id, ready);
  await addVideo(user.id, { title: "Backup Video", link: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
  const first = backup();
  expect(first).toMatchObject({ status: 0 });
  expect(first.text).toContain("2 new files");
  expect(first.text).not.toContain(new URL(process.env.DATABASE_URL!).password);
  expect(copies()).toEqual(storedFiles());
  const dump = readdirSync(path.join(folder, "backups")).find((n) => n.endsWith(".dump"))!;
  const sql = path.join(folder, "dump.sql");
  expect(spawnSync(pgTool("pg_restore"), ["-f", sql, path.join(folder, "backups", dump)]).status).toBe(0);
  const text = readFileSync(sql, "utf8");
  expect(text).toContain("Backup Person");
  expect(text).toContain("Backup Video");
  expect(text).not.toContain("session-token-hash");
  expect(backup().text).toContain("0 new files");
});
it("puts lost photos back without touching those that exist", { timeout: 60_000 }, async () => {
  const user = await seedUser();
  await addPhoto(user.id, ready);
  backup();
  const [large, small] = storedFiles();
  rmSync(path.join(UPLOADS, large));
  writeFileSync(path.join(UPLOADS, small), "current");
  expect(backup("restore-photos").text).toContain("put back: 1");
  expect(readFileSync(path.join(UPLOADS, large), "utf8")).toBe("large");
  expect(readFileSync(path.join(UPLOADS, small), "utf8")).toBe("current");
});
it("reports a photo that is missing in the storage and was never copied", { timeout: 60_000 }, async () => {
  await addPhoto((await seedUser()).id, ready);
  rmSync(path.join(UPLOADS, storedFiles()[0]));
  const result = backup();
  expect(result.status).toBe(1);
  expect(result.text).toContain("1 MISSING");
});
it("does not bring back photos that were removed or whose owner was deleted", { timeout: 60_000 }, async () => {
  const [admin, user, leaving] = [await seedUser({ role: "admin" }), await seedUser(), await seedUser()];
  for (const u of [user, user, leaving]) await addPhoto(u.id, ready);
  backup();
  await removeItem(user.id, (await getPortfolio(user.id)).photos[0].id);
  await deleteMember(admin.id, leaving.id);
  const before = storedFiles();
  expect(before).toHaveLength(2);
  backup("restore-photos");
  expect(storedFiles()).toEqual(before);
});
it("fails clearly when the database cannot be reached", { timeout: 60_000 }, () => {
  const saved = process.env.DATABASE_URL;
  try {
    process.env.DATABASE_URL = "postgres://nobody:pass-word-x@127.0.0.1:5999/none_test";
    const result = backup();
    expect(result.status).toBe(1);
    expect(result.text).not.toContain("pass-word-x");
  } finally {
    process.env.DATABASE_URL = saved;
  }
  expect(existsSync(path.join(folder, "backups/photos"))).toBe(true);
});
