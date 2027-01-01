import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { inTurn } from "@/db";
import { bookings, calendarDays, requirements, users } from "@/db/schema";
import { getCalendar, markDays } from "@/services/calendar";
import { addEquipment } from "@/services/equipment";
import { changeMobile, deleteMember, setStatus } from "@/services/members";
import { accept, cancelBooking, closeRequirement, countNotifications, decline, markNotificationsSeen, offer, rejectMember, selectMember } from "@/services/requirements";
import { dayFromNow, db, newMobile, resetDb, seedBooking, seedPost, seedUser } from "./support/db";

beforeEach(resetDb);
afterAll(resetDb);

const ROUNDS = 15;
/** Runs everything at once. Database errors such as deadlocks fail the test; refusals do not. */
async function together(...work: Promise<unknown>[]) {
  const results = await Promise.allSettled(work);
  const broken = results.filter((r) => r.status === "rejected").map((r) => String((r.reason as Error).cause ?? r.reason));
  expect(broken).toEqual([]);
  return results.map((r) => (r.status === "fulfilled" ? r.value : null));
}
/** What must hold at any time: places respected, one booking a day, and every confirmed day booked. */
async function checkConsistent() {
  const confirmed = await db.select().from(bookings).where(eq(bookings.status, "confirmed"));
  const posts = await db.select().from(requirements);
  for (const post of posts) expect(confirmed.filter((b) => b.requirementId === post.id).length).toBeLessThanOrEqual(post.peopleNeeded);
  expect(new Set(confirmed.map((b) => b.memberId + b.day)).size).toBe(confirmed.length);
  const days = await db.select().from(calendarDays);
  expect(days.filter((d) => d.status === "booked").map((d) => d.userId + d.day).sort()).toEqual(confirmed.map((b) => b.memberId + b.day).sort());
}

describe("simultaneous actions", { timeout: 120_000 }, () => {
  it("eight people accept the last two places", async () => {
    const poster = await seedUser();
    const post = await seedPost(poster.id, { peopleNeeded: 2 });
    const members = await Promise.all(Array.from({ length: 8 }, () => seedUser()));
    for (const m of members) await seedBooking(post, m.id, "selected", true);
    const results = await together(...members.map((m) => accept(m.id, post.id)));
    expect(results.filter((r) => r === null)).toHaveLength(2);
    expect(results.filter((r) => r === "err_req_filled")).toHaveLength(6);
    await checkConsistent();
  });
  it("one member accepts several posts for the same day, and one post several times", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [a, b, member] = [await seedUser(), await seedUser(), await seedUser()];
      const posts = [await seedPost(a.id), await seedPost(b.id), await seedPost(b.id)];
      for (const p of posts) await seedBooking(p, member.id, "selected", true);
      const results = await together(...posts.flatMap((p) => [accept(member.id, p.id), accept(member.id, p.id)]));
      expect(results.filter((r) => r === null)).toHaveLength(1);
      await checkConsistent();
    }
  });
  it("the same offer or invitation several times creates one booking", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    const results = await together(...Array.from({ length: 5 }, () => offer(member.id, post.id)), selectMember(poster.id, post.id, member.id, true));
    expect(results.filter((r) => r === null).length).toBeGreaterThanOrEqual(1);
    expect(await db.select().from(bookings)).toHaveLength(1);
  });
  it("accept against every other step on the same post", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [poster, member, other] = [await seedUser(), await seedUser(), await seedUser()];
      const post = await seedPost(poster.id, { peopleNeeded: 2 });
      await seedBooking(post, member.id, "selected", true);
      await seedBooking(post, other.id, "confirmed");
      await together(accept(member.id, post.id), cancelBooking(member.id, post.id, member.id), cancelBooking(poster.id, post.id, other.id),
        decline(member.id, post.id), rejectMember(poster.id, post.id, member.id), offer(member.id, post.id),
        ...(i % 2 ? [closeRequirement(poster.id, post.id, "cancelled")] : []));
      await checkConsistent();
    }
  });
  it("accept against calendar changes for the same day", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [poster, member] = [await seedUser(), await seedUser()];
      const post = await seedPost(poster.id);
      await seedBooking(post, member.id, "selected", true);
      const [result] = await together(accept(member.id, post.id), markDays(member.id, [post.day, dayFromNow(1)], "available"), markDays(member.id, [post.day], "clear"));
      expect(result).toBeNull();
      expect((await getCalendar(member.id))[post.day]).toBe("booked");
    }
  });
  it("posters who close many posts while the same people accept others", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      await resetDb();
      const posters = await Promise.all(Array.from({ length: 4 }, () => seedUser()));
      const members = await Promise.all(Array.from({ length: 4 }, () => seedUser()));
      const posts = await Promise.all(posters.map((p) => seedPost(p.id, { peopleNeeded: 4 })));
      for (const [j, m] of members.entries()) for (const k of [0, 1, 2, 3]) await seedBooking(posts[(j + k) % 4], m.id, "selected", true);
      await together(...members.map((m, j) => accept(m.id, posts[j].id)), closeRequirement(posters[2].id, posts[2].id, "cancelled"),
        closeRequirement(posters[3].id, posts[3].id, "cancelled"), ...members.map((m) => markNotificationsSeen(m.id, new Date())));
      await checkConsistent();
    }
  });
  it("accepting while the notifications page marks things read", async () => {
    for (let i = 0; i < ROUNDS; i++) {
      const [poster, member] = [await seedUser(), await seedUser()];
      const posts = await Promise.all(Array.from({ length: 12 }, () => seedPost(poster.id)));
      for (const p of posts) await seedBooking(p, member.id, "selected", true);
      const [result] = await together(accept(member.id, posts[i % 12].id), ...Array.from({ length: 4 }, () => markNotificationsSeen(member.id, new Date())));
      expect(result).toBeNull();
    }
  });
  it("offering for one post while accepting another for the same day leaves no open offer", async () => {
    for (let i = 0; i < ROUNDS * 2; i++) {
      const [poster, member] = [await seedUser(), await seedUser()];
      const [a, b] = [await seedPost(poster.id), await seedPost(poster.id)];
      await seedBooking(a, member.id, "selected", true);
      await together(accept(member.id, a.id), offer(member.id, b.id));
      expect(await db.select().from(bookings).where(and(eq(bookings.memberId, member.id), inArray(bookings.status, ["interested", "selected"])))).toEqual([]);
    }
  });
  it("deleting a poster while people accept and cancel", async () => {
    const admin = await seedUser({ role: "admin" });
    for (let i = 0; i < ROUNDS; i++) {
      const [poster, member, second] = [await seedUser(), await seedUser(), await seedUser()];
      const [a, b, c] = [await seedPost(poster.id), await seedPost(poster.id, { day: dayFromNow(11) }), await seedPost(poster.id, { day: dayFromNow(12) })];
      await seedBooking(a, member.id, "confirmed");
      await seedBooking(b, member.id, "selected", true);
      await seedBooking(c, second.id, "selected", true);
      await together(deleteMember(admin.id, poster.id), cancelBooking(member.id, a.id, member.id), accept(member.id, b.id), accept(second.id, c.id));
      await checkConsistent();
    }
  });
  it("deleting a member while they accept or change their calendar", async () => {
    const admin = await seedUser({ role: "admin" });
    for (let i = 0; i < ROUNDS; i++) {
      const [poster, member] = [await seedUser(), await seedUser()];
      const post = await seedPost(poster.id);
      await seedBooking(post, member.id, "selected", true);
      const results = await Promise.allSettled([deleteMember(admin.id, member.id), accept(member.id, post.id), markDays(member.id, [dayFromNow(1)], "available")]);
      // The member no longer exists, so a refused reference is fine; a deadlock or a failed deletion is not.
      expect(results[0]).toEqual({ status: "fulfilled", value: true });
      expect(results.flatMap((r) => (r.status === "rejected" ? [String(r.reason.cause)] : [])).filter((e) => e.includes("deadlock"))).toEqual([]);
    }
  });
  it("changing a login number while the member accepts, marks days or adds equipment", async () => {
    const [admin, poster] = [await seedUser({ role: "admin" }), await seedUser()];
    for (let i = 0; i < ROUNDS; i++) {
      const member = await seedUser();
      const post = await seedPost(poster.id);
      await seedBooking(post, member.id, "selected", true);
      await together(changeMobile(admin.id, member.id, newMobile()), accept(member.id, post.id), markDays(member.id, [dayFromNow(1)], "available"),
        addEquipment(member.id, { kind: "camera", brand: "Sony", model: "A7" }));
    }
  });
  it("60 changes at once finish quickly, and pages can still be read meanwhile", async () => {
    const poster = await seedUser();
    const post = await seedPost(poster.id, { peopleNeeded: 20 });
    const members = await Promise.all(Array.from({ length: 20 }, () => seedUser()));
    await markDays(poster.id, [dayFromNow(1)], "booked");
    const timed = async (work: Promise<unknown>) => { const start = performance.now(); await work; return performance.now() - start; };
    const alone = await timed(markDays(poster.id, [dayFromNow(2)], "booked"));
    const start = performance.now();
    const writes = members.flatMap((m) => [timed(offer(m.id, post.id)), timed(markDays(m.id, [dayFromNow(1)], "available")), timed(markNotificationsSeen(m.id, new Date()))]);
    const reads = members.map((m) => timed(countNotifications(m.id)));
    const slowestRead = Math.max(...await Promise.all(reads));
    const slowestWrite = Math.max(...await Promise.all(writes));
    console.log(`one change ${Math.round(alone)} ms; of 60 at once the slowest ${Math.round(slowestWrite)} ms, slowest read ${Math.round(slowestRead)} ms, total ${Math.round(performance.now() - start)} ms`);
    expect(slowestWrite).toBeLessThan(2000);
    expect(slowestRead).toBeLessThan(2000);
    expect(await db.select().from(bookings)).toHaveLength(20);
  });
  it("one stuck change delays pages by seconds only, ends by itself and leaves the connections usable", async () => {
    const user = await seedUser();
    const stuck = inTurn(async (tx) => {
      await tx.update(users).set({ statusReason: "stuck" }).where(eq(users.id, user.id));
      await new Promise((r) => setTimeout(r, 12_000));
      await tx.select().from(users);
    }).then(() => "finished", () => "failed");
    await new Promise((r) => setTimeout(r, 200));
    const start = performance.now();
    const waiting = Array.from({ length: 12 }, () => markDays(user.id, [dayFromNow(1)], "booked").then(() => "ok", (e: Error) => (e.cause as { code?: string })?.code));
    await countNotifications(user.id);
    expect(performance.now() - start).toBeLessThan(6000);
    const results = await Promise.all(waiting);
    expect(results.filter((r) => r === "55P03").length).toBeGreaterThanOrEqual(10);
    expect(await stuck).toBe("failed");
    expect(await markDays(user.id, [dayFromNow(2)], "booked")).toBe(true);
    expect((await db.select().from(users))[0].statusReason).toBeNull();
    const limits = await Promise.all(Array.from({ length: 10 }, () => db.execute("select current_setting('lock_timeout') a, current_setting('statement_timeout') b, current_setting('idle_in_transaction_session_timeout') c")));
    for (const { rows } of limits) expect(rows).toEqual([{ a: "0", b: "0", c: "0" }]);
  });
  it("suspending a member while they accept", async () => {
    const [admin, poster] = [await seedUser({ role: "admin" }), await seedUser()];
    for (let i = 0; i < ROUNDS; i++) {
      const member = await seedUser();
      const post = await seedPost(poster.id);
      await seedBooking(post, member.id, "selected", true);
      await together(setStatus(admin.id, member.id, "suspended", "x"), accept(member.id, post.id));
      const active = await db.select().from(bookings).where(and(eq(bookings.memberId, member.id), inArray(bookings.status, ["selected", "confirmed"])));
      // Whichever came first, a suspended member keeps no booking.
      expect(active).toEqual([]);
    }
    await checkConsistent();
  });
});
