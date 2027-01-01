import { spawnSync } from "node:child_process";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { auditLog, sessions, users } from "@/db/schema";
import { checkLogin } from "@/services/members";
import { db, newMobile, PASSWORD, resetDb, seedUser } from "./support/db";

beforeEach(resetDb);
afterAll(resetDb);

const createAdmin = (...args: string[]) =>
  spawnSync(process.execPath, [path.resolve("node_modules/tsx/dist/cli.mjs"), "scripts/create-admin.ts", ...args],
    { encoding: "utf8", env: process.env });
const password = (output: string) => /password: (\S+)/i.exec(output)![1];

it("creates an admin with a temporary password, and a new one each time", { timeout: 60_000 }, async () => {
  const mobile = newMobile();
  const first = createAdmin(`+91${mobile}`, "આશા પટેલ");
  expect(first.status).toBe(0);
  expect(await db.select().from(users)).toMatchObject([{ mobile, role: "admin", status: "approved", mustChangePassword: true }]);
  const [admin] = await db.select().from(users);
  expect((admin.temporaryPasswordExpiresAt!.getTime() - Date.now()) / 3_600_000).toBeCloseTo(72, 0);
  expect(await db.select().from(auditLog)).toMatchObject([{ targetId: admin.id, action: "admin_created_or_reset" }]);
  const second = createAdmin(mobile, "Asha Patel");
  expect(password(second.stdout)).not.toBe(password(first.stdout));
  expect(await checkLogin(mobile, password(first.stdout))).toEqual({ error: "err_login" });
  expect(await checkLogin(mobile, password(second.stdout))).toHaveProperty("user");
});

it("replaces the password and sessions of an existing member", { timeout: 60_000 }, async () => {
  const user = await seedUser({ status: "suspended", statusReason: "x" });
  await db.insert(sessions).values({ userId: user.id, tokenHash: "a", expiresAt: new Date(Date.now() + 60_000) });
  expect(createAdmin(user.mobile, "Boss").status).toBe(0);
  expect((await db.select().from(users).where(eq(users.id, user.id)))[0])
    .toMatchObject({ role: "admin", status: "approved", statusReason: null, mustChangePassword: true });
  expect(await db.select().from(sessions)).toHaveLength(0);
  expect(await checkLogin(user.mobile, PASSWORD)).toEqual({ error: "err_login" });
});

it("refuses bad input", { timeout: 60_000 }, async () => {
  expect(createAdmin("123", "Boss").status).toBe(1);
  expect(createAdmin(newMobile()).status).toBe(1);
  expect(await db.select().from(users)).toHaveLength(0);
});
