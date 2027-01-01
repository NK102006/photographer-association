import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { sessions, users } from "@/db/schema";
import { changePassword, checkLogin, resetPassword } from "@/services/members";
import { db, PASSWORD, resetDb, seedUser } from "./support/db";

/** Runs once, after the current password was checked and before the new one is saved. */
const gap = vi.hoisted(() => ({ run: undefined as (() => Promise<void>) | undefined }));
vi.mock("@/lib/password", async (original) => {
  const real = await original<typeof import("@/lib/password")>();
  return {
    ...real,
    hashPassword: async (password: string) => {
      const run = gap.run;
      gap.run = undefined;
      await run?.();
      return real.hashPassword(password);
    },
  };
});

beforeEach(resetDb);
afterAll(resetDb);

it("an admin reset during a member's password change wins", async () => {
  const [admin, user] = [await seedUser({ role: "admin" }), await seedUser()];
  let temporary: string | null = null;
  gap.run = async () => { temporary = await resetPassword(admin.id, user.id); };
  expect(await changePassword(user.id, PASSWORD, "Tripod-Lens-42")).toBe(false);
  expect(temporary).not.toBeNull();
  expect(await checkLogin(user.mobile, "Tripod-Lens-42")).toEqual({ error: "err_login" });
  expect(await checkLogin(user.mobile, temporary!)).toHaveProperty("user");
  expect((await db.select().from(users)).find((u) => u.id === user.id)!.mustChangePassword).toBe(true);
  expect(await db.select().from(sessions)).toHaveLength(0);
});

it("of two simultaneous password changes exactly one is saved", async () => {
  const user = await seedUser();
  const next = ["Tripod-Lens-42", "Shutter-Speed-9"];
  const results = await Promise.all(next.map((password) => changePassword(user.id, PASSWORD, password)));
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(await checkLogin(user.mobile, next[results.indexOf(true)])).toHaveProperty("user");
  expect(await checkLogin(user.mobile, next[results.indexOf(false)])).toEqual({ error: "err_login" });
});
