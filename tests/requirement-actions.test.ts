import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loginAction } from "@/actions/auth";
import { saveProfileAction } from "@/actions/profile";
import * as actions from "@/actions/requirements";
import { markDaysAction } from "@/actions/work";
import { auditLog, bookings, categories, cities, requirements, users } from "@/db/schema";
import { countNotifications } from "@/services/requirements";
import { dayFromNow, db, PASSWORD, resetDb, seedBooking, seedPost, seedUser, snapshot } from "./support/db";
import { form, newBrowser, outcome } from "./support/request";

beforeEach(resetDb);
afterAll(resetDb);

async function signIn(options: Parameters<typeof seedUser>[0] = {}) {
  newBrowser();
  const user = await seedUser(options);
  await outcome(loginAction({}, form({ mobile: user.mobile, password: PASSWORD })));
  return user;
}
const postForm = (change: Record<string, string> = {}) =>
  form({ day: dayFromNow(5), categoryId: "1", cityId: "1", area: "", peopleNeeded: "2", note: "", ...change });
const create = (change?: Record<string, string>) => outcome(actions.createRequirementAction({}, postForm(change)));
const mine = (requirementId: string, step: string) => outcome(actions.myBookingAction({}, form({ requirementId, step })));
const theirs = (requirementId: string, memberId: string, step: string) =>
  outcome(actions.postBookingAction({}, form({ requirementId, memberId, step })));
const spend = (key: string, count: number) => db.execute(`insert into rate_limits values ('${key}', ${count}, now() + interval '10 minutes')`);
const TARGET = crypto.randomUUID();

describe("who may use the actions", () => {
  const calls = (post: string, member: string): [string, () => Promise<unknown>][] => [
    ["create", () => create()], ["offer", () => mine(post, "offer")], ["accept", () => mine(post, "accept")], ["select", () => theirs(post, member, "select")],
    ["invite", () => theirs(post, member, "invite")], ["close", () => outcome(actions.cancelRequirementAction({}, form({ requirementId: post })))],
    ["seen", () => outcome(actions.markSeenAction(Date.now()))], ["remove", () => outcome(actions.removeRequirementAction({}, form({ requirementId: post })))],
  ];
  it("nobody signed out, waiting, rejected or with a temporary password", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    await seedBooking(post, member.id, "selected", true);
    const visitors: [string, () => Promise<unknown>, object][] = [
      ["signed out", async () => newBrowser(), { redirect: "/login" }], ["pending", () => signIn({ status: "pending" }), { notFound: true }],
      ["rejected", () => signIn({ status: "rejected" }), { notFound: true }],
      ["temporary", () => signIn({ mustChangePassword: true }), { redirect: "/change-password" }],
    ];
    for (const [who, enter, expected] of visitors) {
      await enter();
      const before = await snapshot();
      for (const [name, call] of calls(post.id, member.id)) expect([who, name, await call()]).toEqual([who, name, expected]);
      expect(await snapshot()).toEqual(before);
    }
  });
  it("other people's posts and bookings stay unchanged, and only admins remove posts", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id, { peopleNeeded: 3 });
    await seedBooking(post, member.id, "confirmed");
    await signIn();
    const before = await snapshot();
    for (const step of ["select", "reject", "cancel", "invite"]) {
      expect([step, await theirs(post.id, member.id, step)]).toMatchObject([step, { ok: false, message: "err_req_closed" }]);
    }
    expect(await mine(post.id, "cancel")).toMatchObject({ ok: false });
    expect(await outcome(actions.cancelRequirementAction({}, form({ requirementId: post.id })))).toMatchObject({ message: "err_req_closed" });
    expect(await outcome(actions.removeRequirementAction({}, form({ requirementId: post.id })))).toEqual({ notFound: true });
    expect(await snapshot()).toEqual(before);
    await signIn({ role: "admin" });
    expect(await outcome(actions.removeRequirementAction({}, form({ requirementId: post.id })))).toMatchObject({ ok: true });
    expect((await db.select().from(requirements))[0].status).toBe("removed");
  });
});

describe("posting", () => {
  it("stores one post for the signed-in member and opens it", async () => {
    const user = await signIn();
    const result = await create({ area: " Adajan ", note: "Two cameras", posterId: TARGET, status: "removed", budget: "9" });
    const [row] = await db.select().from(requirements);
    expect(row).toMatchObject({ posterId: user.id, day: dayFromNow(5), area: "Adajan", peopleNeeded: 2, note: "Two cameras", status: "open" });
    expect(result).toEqual({ redirect: `/requirements/${row.id}` });
  });
  it("refuses hidden or unknown categories and cities", async () => {
    await signIn();
    await db.update(categories).set({ active: false }).where(eq(categories.id, 2));
    await db.update(cities).set({ active: false }).where(eq(cities.id, 2));
    for (const [name, value] of [["categoryId", "2"], ["categoryId", "9999"], ["cityId", "2"], ["cityId", "9999"], ["categoryId", "9999999999"]]) {
      expect([name, value, Object.keys(((await create({ [name]: value })) as { fields?: object }).fields ?? {})]).toEqual([name, value, [name]]);
    }
    expect(await db.select().from(requirements)).toEqual([]);
  });
  it("20 posts a day, and refused forms do not count", async () => {
    await signIn();
    for (let i = 0; i < 25; i++) await create({ day: "" });
    const results = await Promise.all(Array.from({ length: 22 }, () => create()));
    expect(results.filter((r) => "redirect" in r)).toHaveLength(20);
    expect(await create()).toMatchObject({ message: "err_rate" });
    expect(await db.select().from(requirements)).toHaveLength(20);
  });
});

describe("limits and strange input", () => {
  it("bad ids and steps change nothing", async () => {
    const user = await signIn();
    const post = await seedPost((await seedUser()).id);
    const before = await snapshot();
    for (const id of ["", "x", "' or 1=1 --", TARGET]) expect(await mine(id, "offer")).toMatchObject({ ok: false });
    for (const step of ["", "confirmed", "constructor"]) {
      expect(await mine(post.id, step)).toMatchObject({ ok: false });
      expect(await theirs(post.id, user.id, step)).toMatchObject({ ok: false });
    }
    for (const until of [NaN, -1, Infinity, "x", null, {}]) await actions.markSeenAction(until);
    expect(await snapshot()).toEqual(before);
  });
  it("a time in the future does not hide later news", async () => {
    const [user, poster] = [await signIn({ categoryIds: [1] }), await seedUser()];
    await actions.markSeenAction(8.64e15);
    await new Promise((r) => setTimeout(r, 5));
    await seedPost(poster.id);
    expect(await countNotifications(user.id)).toBe(1);
  });
  it("100 booking steps an hour", async () => {
    const user = await signIn();
    const post = await seedPost((await seedUser()).id);
    await spend(`booking:${user.id}`, 99);
    expect(await mine(post.id, "offer")).toMatchObject({ ok: true });
    expect(await mine(post.id, "decline")).toMatchObject({ message: "err_rate" });
    expect(await theirs(post.id, TARGET, "select")).toMatchObject({ message: "err_rate" });
  });
  it.each([["invite", 30], ["select", 0]] as const)("30 invitations a day; step %s for 31 uninvolved people books %i", async (step, booked) => {
    const user = await signIn();
    const post = await seedPost(user.id, { peopleNeeded: 20 });
    for (let i = 0; i < 31; i++) await theirs(post.id, (await seedUser()).id, step);
    expect(await db.select().from(bookings)).toHaveLength(booked);
  });
  it("invitations count as contact views, warn once, and only the view limits spare admins", async () => {
    const actions = async () => (await db.select().from(auditLog)).map((a) => a.action);
    const invite = async (post: string) => theirs(post, (await seedUser()).id, "invite");
    for (const [key, used] of [["view:hour", 59], ["view:day", 149]] as const) {
      const user = await signIn();
      const post = await seedPost(user.id, { peopleNeeded: 20 });
      await spend(`${key}:${user.id}`, used);
      expect(await invite(post.id)).toMatchObject({ ok: true });
      for (let i = 0; i < 2; i++) expect(await invite(post.id)).toMatchObject({ message: "err_rate" });
      expect(await actions()).toEqual(["view_limit_reached"]);
      await db.delete(auditLog);
    }
    for (const role of ["member", "admin"] as const) {
      const user = await signIn({ role });
      const post = await seedPost(user.id, { peopleNeeded: 20 });
      if (role === "admin") await spend(`view:hour:${user.id}`, 500);
      await spend(`invite:${user.id}`, 29);
      expect([role, await invite(post.id)]).toMatchObject([role, { ok: true }]);
      for (let i = 0; i < 3; i++) expect([role, await invite(post.id)]).toMatchObject([role, { message: "err_rate" }]);
      expect(await actions()).toEqual(["invite_limit_reached"]);
      await db.delete(auditLog);
    }
  });
  it("the calendar form names a confirmed booking as the reason", async () => {
    const user = await signIn();
    const post = await seedPost((await seedUser()).id);
    await seedBooking(post, user.id, "confirmed");
    const before = await snapshot();
    expect(await outcome(markDaysAction([post.day], "available"))).toMatchObject({ message: "err_day_confirmed" });
    expect(await snapshot()).toEqual(before);
  });
  it("the log keeps the old and new name in full", async () => {
    const [from, to] = ["A".repeat(80), "B".repeat(80)];
    const user = await signIn({ fullName: from });
    await outcome(saveProfileAction({}, form({ fullName: to, cityId: "1", categoryIds: ["1"] })));
    const [entry] = await db.select().from(auditLog).where(eq(auditLog.targetId, user.id));
    expect(entry.detail).toContain(from);
    expect(entry.detail).toContain(to);
  });
  it("suspending ends the poster's posts for others", async () => {
    const poster = await seedUser();
    const post = await seedPost(poster.id);
    await db.update(users).set({ status: "suspended" }).where(eq(users.id, poster.id));
    await signIn();
    expect(await mine(post.id, "offer")).toMatchObject({ message: "err_req_closed" });
  });
});
