import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addEquipmentAction, markDaysAction, removeEquipmentAction } from "@/actions/work";
import { calendarDays, equipment } from "@/db/schema";
import { lastDay, today } from "@/lib/calendar";
import { daySchema, equipmentSchema } from "@/lib/validation";
import { getCalendar, markDays } from "@/services/calendar";
import { addEquipment, getEquipment } from "@/services/equipment";
import { deleteMember } from "@/services/members";
import { db, resetDb, seedEquipment, seedUser, snapshot } from "./support/db";
import { form, outcome, request } from "./support/request";
import { createSession } from "@/lib/session";

beforeEach(resetDb);
afterEach(() => vi.useRealTimers());
afterAll(resetDb);

async function signIn(options: Parameters<typeof seedUser>[0] = {}) {
  const user = await seedUser(options);
  request.cookies.clear();
  await createSession(user.id);
  return user;
}
const add = (change: Record<string, string> = {}) =>
  outcome(addEquipmentAction({}, form({ kind: "camera", brand: "Sony", model: "A7 IV", ...change })));
/** Only the date is faked; timers keep running so the database still works. */
const setTime = (iso: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });
const plus = (days: number) => new Date(Date.parse(today()) + days * 86_400_000).toISOString().slice(0, 10);

describe("equipment form", () => {
  const parse = (change: Record<string, unknown>) =>
    equipmentSchema.safeParse({ kind: "lens", brand: "Canon", brandOther: "", model: "24-70mm f/2.8", ...change });
  it("accepts every type and brand, and a typed brand", () => {
    for (const kind of ["camera", "lens", "drone", "gimbal", "light", "audio", "other"]) expect(parse({ kind }).success).toBe(true);
    for (const brand of ["Sony", "Nikon", "Canon"]) expect(parse({ brand }).data).toMatchObject({ brand });
    expect(parse({ brand: "other", brandOther: " DJI " }).data).toEqual({ kind: "lens", brand: "DJI", model: "24-70mm f/2.8" });
    expect(parse({ brand: "other", brandOther: "sony" }).data).toMatchObject({ brand: "Sony" });
  });
  it.each([
    ["no type", { kind: null }, "kind"], ["unknown type", { kind: "car" }, "kind"], ["no brand", { brand: "" }, "brand"],
    ["unlisted brand", { brand: "DJI" }, "brand"], ["other without a name", { brand: "other", brandOther: "  " }, "brandOther"],
    ["long brand", { brand: "other", brandOther: "x".repeat(41) }, "brandOther"], ["no model", { model: " " }, "model"],
    ["long model", { model: "x".repeat(81) }, "model"],
  ])("refuses: %s", (_, change, field) => expect(parse(change).error?.issues.map((i) => i.path[0])).toEqual([field]));
});

describe("equipment", () => {
  it.each(["pending", "approved", "rejected"] as const)("a %s member adds and removes own items", async (status) => {
    const user = await signIn({ status });
    expect(await add()).toMatchObject({ ok: true });
    const [item] = await getEquipment(user.id);
    expect(item).toMatchObject({ kind: "camera", brand: "Sony", model: "A7 IV" });
    expect(await outcome(removeEquipmentAction(form({ id: String(item.id) })))).toEqual({ redirect: "/equipment" });
    expect(await getEquipment(user.id)).toEqual([]);
  });
  it("refuses duplicates in any case, but not for another type or member", async () => {
    const user = await signIn();
    await add();
    expect(await add({ model: "a7 iv" })).toMatchObject({ fields: { model: "err_equipment_exists" } });
    expect(await add({ brand: "other", brandOther: "SONY", model: " A7  IV " })).toMatchObject({ fields: { model: "err_equipment_exists" } });
    expect(await add({ kind: "other" })).toMatchObject({ ok: true });
    await signIn();
    expect(await add()).toMatchObject({ ok: true });
    expect(await getEquipment(user.id)).toHaveLength(2);
  });
  it("holds at most 40 items, also when many arrive at once", async () => {
    const user = await signIn();
    await seedEquipment(user.id, ...Array.from({ length: 37 }, (_, i) => `Sony M${i}`));
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => add({ model: `New ${i}` })));
    expect(results.filter((r) => "ok" in r && r.ok)).toHaveLength(3);
    expect(results.filter((r) => "message" in r && r.message === "err_equipment_full")).toHaveLength(7);
    expect(await getEquipment(user.id)).toHaveLength(40);
  });
  it("adds the same item once when it is sent several times at once", async () => {
    const user = await signIn();
    const results = await Promise.all(Array.from({ length: 6 }, () => add()));
    expect(results.filter((r) => "ok" in r && r.ok)).toHaveLength(1);
    expect(await getEquipment(user.id)).toHaveLength(1);
  });
  it("never removes or adds for somebody else", async () => {
    const other = await seedUser();
    const [item] = await seedEquipment(other.id, "Sony A7");
    const user = await signIn();
    for (const id of [String(item.id), "0", "-1", "abc", "", "1.5", "99999999999", `${item.id} or 1=1`]) {
      // The answer is the same as for an own item, so it does not reveal which ids exist.
      expect(await outcome(removeEquipmentAction(form({ id, userId: other.id, memberId: other.id })))).toEqual({ redirect: "/equipment" });
    }
    await add({ userId: other.id, memberId: other.id });
    expect(await getEquipment(other.id)).toHaveLength(1);
    expect(await getEquipment(user.id)).toHaveLength(1);
  });
});

describe("calendar", () => {
  it("marks several dates, changes and clears them, and keeps other members apart", async () => {
    const other = await seedUser();
    await markDays(other.id, [plus(1)], "booked");
    const user = await signIn();
    expect(await outcome(markDaysAction([plus(0), plus(1), plus(1), plus(2)], "available"))).toMatchObject({ ok: true });
    expect(await outcome(markDaysAction([plus(2)], "booked"))).toMatchObject({ ok: true });
    expect(await outcome(markDaysAction([plus(0), plus(50)], "clear"))).toMatchObject({ ok: true });
    expect(await getCalendar(user.id)).toEqual({ [plus(1)]: "available", [plus(2)]: "booked" });
    expect(await getCalendar(other.id)).toEqual({ [plus(1)]: "booked" });
  });
  it("accepts a whole year at once", async () => {
    const user = await signIn();
    const days: string[] = [];
    for (let i = 0; plus(i) <= lastDay(); i++) days.push(plus(i));
    expect(await outcome(markDaysAction(days, "available"))).toMatchObject({ ok: true });
    expect(Object.keys(await getCalendar(user.id))).toHaveLength(days.length);
  });
  it.each<[string, unknown, unknown]>([
    ["no dates", [], "available"], ["yesterday among good dates", [plus(1), plus(-1)], "available"],
    ["too far among good dates", [plus(1), plus(368)], "available"], ["impossible date", [plus(1), "2027-02-30"], "available"],
    ["other format", ["1/2/2027"], "available"], ["date with time", [`${plus(1)}T00:00`], "available"],
    ["not a list", plus(1), "available"], ["nothing", null, null], ["objects", [{ day: plus(1) }], "available"],
    ["unknown status", [plus(1)], "holiday"], ["clear with a past date", [plus(1), plus(-1)], "clear"],
    ["thousands of dates", Array.from({ length: 5000 }, () => plus(1)), "available"],
  ])("refuses as a whole: %s", async (_, days, status) => {
    const user = await signIn();
    await markDays(user.id, [plus(1)], "booked");
    expect(await outcome(markDaysAction(days, status))).toMatchObject({ ok: false, message: "err_days" });
    expect(await getCalendar(user.id)).toEqual({ [plus(1)]: "booked" });
  });
  it("survives many opposite changes at once", { timeout: 60_000 }, async () => {
    const user = await seedUser();
    // Stored last day first, so that clearing and marking meet the rows in opposite order.
    const days = Array.from({ length: 300 }, (_, i) => plus(300 - i));
    for (let round = 0; round < 30; round++) {
      await db.delete(calendarDays);
      await db.insert(calendarDays).values(days.map((day) => ({ userId: user.id, day, status: "booked" as const })));
      const work = Array.from({ length: 8 }, (_, i) => markDays(user.id, days, i % 2 ? "clear" : "available"));
      const failed = (await Promise.allSettled(work)).filter((r) => r.status === "rejected");
      expect(failed.map((r) => String((r.reason as Error).cause))).toEqual([]);
      expect([0, 300]).toContain(Object.keys(await getCalendar(user.id)).length);
    }
  });
});

describe("date boundaries, in India time", () => {
  const valid = (day: string) => daySchema.safeParse(day).success;
  it("changes day at midnight in India, not in UTC", () => {
    setTime("2027-02-28T18:29:59Z");
    expect(today()).toBe("2027-02-28");
    expect(valid("2027-02-28")).toBe(true);
    setTime("2027-02-28T18:30:00Z");
    expect(today()).toBe("2027-03-01");
    expect([valid("2027-02-28"), valid("2027-03-01"), valid("2028-03-01"), valid("2028-03-02")]).toEqual([false, true, true, false]);
    setTime("2026-12-31T18:30:00Z");
    expect([today(), lastDay()]).toEqual(["2027-01-01", "2028-01-01"]);
  });
  it("knows month ends and leap days", () => {
    setTime("2027-06-01T06:00:00Z");
    expect([valid("2028-02-29"), valid("2027-06-31"), valid("2027-06-30"), valid("2028-04-31")]).toEqual([true, false, true, false]);
    setTime("2026-06-01T06:00:00Z");
    expect(valid("2027-02-29")).toBe(false);
    setTime("2028-02-29T06:00:00Z");
    expect([valid("2028-02-29"), valid("2029-02-28"), valid("2029-02-29"), valid("2029-03-01")]).toEqual([true, true, false, false]);
  });
  it("saves today just after midnight and drops days that have passed", async () => {
    setTime("2027-02-28T18:29:00Z");
    const user = await signIn();
    expect(await outcome(markDaysAction(["2027-02-28", "2027-03-01"], "booked"))).toMatchObject({ ok: true });
    setTime("2027-02-28T18:31:00Z");
    expect(await getCalendar(user.id)).toEqual({ "2027-03-01": "booked" });
    expect(await outcome(markDaysAction(["2027-02-28"], "available"))).toMatchObject({ message: "err_days" });
    expect(await outcome(markDaysAction(["2027-03-01", "2028-02-29"], "available"))).toMatchObject({ ok: true });
    expect((await db.select().from(calendarDays)).map((d) => d.day).sort()).toEqual(["2027-03-01", "2028-02-29"]);
  });
});

describe("limits and access", () => {
  it("lets equipment and calendar share 120 changes in 15 minutes", async () => {
    const user = await signIn();
    await db.execute(`insert into rate_limits values ('work:${user.id}', 118, now() + interval '10 minutes')`);
    expect(await add()).toMatchObject({ ok: true });
    expect(await outcome(markDaysAction([plus(1)], "booked"))).toMatchObject({ ok: true });
    expect(await add({ model: "FX3" })).toMatchObject({ message: "err_rate" });
    expect(await outcome(markDaysAction([plus(2)], "booked"))).toMatchObject({ message: "err_rate" });
  });
  it("counts removing equipment as a change", async () => {
    const user = await signIn();
    const [item] = await seedEquipment(user.id, "Sony A7");
    await db.execute(`insert into rate_limits values ('work:${user.id}', 120, now() + interval '10 minutes')`);
    expect(await outcome(removeEquipmentAction(form({ id: String(item.id) })))).toEqual({ redirect: "/equipment?limit=1" });
    expect(await getEquipment(user.id)).toHaveLength(1);
    await db.execute(`update rate_limits set count = 119 where key = 'work:${user.id}'`);
    expect(await outcome(removeEquipmentAction(form({ id: String(item.id) })))).toEqual({ redirect: "/equipment" });
    expect(await getEquipment(user.id)).toHaveLength(0);
    expect(await add()).toMatchObject({ message: "err_rate" });
  });
  it("does nothing for visitors, suspended members or temporary passwords", async () => {
    const calls = async (id: number) => [await add({ model: "New" }), await outcome(removeEquipmentAction(form({ id: String(id) }))),
      await outcome(markDaysAction([plus(1)], "booked"))];
    const target = await seedUser();
    const [item] = await seedEquipment(target.id, "Sony A7");
    let before = await snapshot();
    expect(await calls(item.id)).toEqual(Array(3).fill({ redirect: "/login" }));
    expect(await snapshot()).toEqual(before);
    for (const [options, path] of [[{ status: "suspended" }, "/login"], [{ mustChangePassword: true }, "/change-password"]] as const) {
      const user = await signIn(options);
      const [own] = await seedEquipment(user.id, "Sony A7");
      before = await snapshot();
      expect(await calls(own.id)).toEqual(Array(3).fill({ redirect: path }));
      expect(await snapshot()).toEqual(before);
    }
  });
  it("deleting a member removes equipment and calendar, and nobody else's", async () => {
    const [admin, user, other] = [await seedUser({ role: "admin" }), await seedUser(), await seedUser()];
    for (const { id } of [user, other]) {
      await addEquipment(id, { kind: "lens", brand: "Canon", model: "50mm" });
      await markDays(id, [plus(1)], "booked");
    }
    await deleteMember(admin.id, user.id);
    expect(await db.select().from(equipment).where(eq(equipment.userId, user.id))).toEqual([]);
    expect((await db.select().from(calendarDays)).map((d) => d.userId)).toEqual([other.id]);
    expect(await getEquipment(other.id)).toHaveLength(1);
  });
});
