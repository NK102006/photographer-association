import { and, eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookings, calendarDays, requirements, users } from "@/db/schema";
import { getCalendar, markDays } from "@/services/calendar";
import { deleteMember, setStatus } from "@/services/members";
import {
  accept, type BookingStatus, cancelBooking, closeRequirement, countNotifications, decline, getForCopy, getRequirement, listAwaitingReply,
  listInvitable, listMyJobs, listMyPosts, listPending, listUpdates, markNotificationsSeen, offer, rejectMember, selectMember, stateOf,
} from "@/services/requirements";
import { dayFromNow, db, resetDb, seedBooking, seedPost, seedUser, snapshot } from "./support/db";

beforeEach(resetDb);
afterEach(() => vi.useRealTimers());
afterAll(resetDb);

const booking = async (requirementId: string, memberId: string) =>
  (await db.select().from(bookings).where(and(eq(bookings.requirementId, requirementId), eq(bookings.memberId, memberId))))[0];
const state = async (id: string, viewer = crypto.randomUUID()) => (await getRequirement(id, { id: viewer, isAdmin: true }))!.state;
const suspend = (id: string, status: "suspended" | "approved" = "suspended") => db.update(users).set({ status }).where(eq(users.id, id));
const setTime = (iso: string) => vi.useFakeTimers({ toFake: ["Date"], now: new Date(iso) });

describe("a booking from offer to confirmation", () => {
  it("fills the place and the calendar, and drops other offers for that day only", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    const [sameDay, invited, otherDay] = [await seedPost(poster.id), await seedPost(poster.id), await seedPost(poster.id, { day: dayFromNow(11) })];
    await seedBooking(sameDay, member.id, "interested");
    await seedBooking(invited, member.id, "selected", true);
    await seedBooking(otherDay, member.id, "interested");
    expect(await offer(member.id, post.id)).toBeNull();
    expect(await booking(post.id, member.id)).toMatchObject({ status: "interested", byPoster: false, seen: false, day: post.day });
    expect(await accept(member.id, post.id)).toBe("err_changed");
    expect(await selectMember(poster.id, post.id, member.id)).toBeNull();
    expect(await booking(post.id, member.id)).toMatchObject({ status: "selected", byPoster: true });
    expect(await accept(member.id, post.id)).toBeNull();
    expect(await state(post.id)).toBe("filled");
    expect(await getCalendar(member.id)).toEqual({ [post.day]: "booked" });
    expect((await booking(sameDay.id, member.id)).status).toBe("declined");
    expect((await booking(invited.id, member.id)).status).toBe("declined");
    expect((await booking(otherDay.id, member.id)).status).toBe("interested");
  });
  it.each(["member", "poster"])("the %s cancels: day available, post open again", async (who) => {
    const [poster, member, other] = [await seedUser(), await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    await seedBooking(post, member.id, "confirmed");
    expect(await cancelBooking(other.id, post.id, member.id)).toBe("err_req_closed");
    expect(await cancelBooking(who === "poster" ? poster.id : member.id, post.id, member.id)).toBeNull();
    expect(await getCalendar(member.id)).toEqual({ [post.day]: "available" });
    expect(await state(post.id)).toBe("open");
    // The one who cancelled may start again; the other side may not undo it.
    expect(await offer(member.id, post.id)).toBe(who === "poster" ? "err_changed" : null);
    expect(await selectMember(poster.id, post.id, member.id)).toBeNull();
  });
  it("more people may be selected than places; the first to accept get them", async () => {
    const [poster, a, b, c] = [await seedUser(), await seedUser(), await seedUser(), await seedUser()];
    const post = await seedPost(poster.id, { peopleNeeded: 2 });
    for (const m of [a, b, c]) expect(await selectMember(poster.id, post.id, m.id, true)).toBeNull();
    expect([await accept(a.id, post.id), await accept(b.id, post.id), await accept(c.id, post.id)]).toEqual([null, null, "err_req_filled"]);
    expect(await getCalendar(c.id)).toEqual({});
    await cancelBooking(a.id, post.id, a.id);
    expect(await accept(c.id, post.id)).toBeNull();
  });
  it("a place freed by a suspended member can be taken, and reactivating them does not exceed the places", async () => {
    const [admin, poster, a, b] = [await seedUser({ role: "admin" }), await seedUser(), await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    await seedBooking(post, a.id, "confirmed");
    await setStatus(admin.id, a.id, "suspended", "x");
    expect(await state(post.id)).toBe("open");
    await selectMember(poster.id, post.id, b.id, true);
    expect(await accept(b.id, post.id)).toBeNull();
    await setStatus(admin.id, a.id, "approved", null);
    expect((await getRequirement(post.id, { id: poster.id, isAdmin: false }))!.confirmed).toBeLessThanOrEqual(1);
  });
});

describe("forbidden and allowed status changes", () => {
  const all: BookingStatus[] = ["interested", "selected", "confirmed", "declined", "not_selected", "cancelled"];
  type Case = [BookingStatus | null, boolean];
  const cases: Case[] = [[null, false], ...all.flatMap((s): Case[] => [[s, false], [s, true]])];
  /** For each step, the starting points from which it must succeed, and the result. */
  const allowed: Record<string, { from: (s: BookingStatus | null, byPoster: boolean) => boolean; to: BookingStatus }> = {
    offer: { from: (s, p) => s === null || (!p && (s === "declined" || s === "cancelled")), to: "interested" },
    decline: { from: (s) => s === "interested" || s === "selected", to: "declined" },
    accept: { from: (s) => s === "selected", to: "confirmed" },
    cancel: { from: (s) => s === "confirmed", to: "cancelled" },
    select: { from: (s, p) => s === "interested" || (p && (s === "not_selected" || s === "cancelled")), to: "selected" },
    invite: { from: (s, p) => s === null || s === "interested" || (p && (s === "not_selected" || s === "cancelled")), to: "selected" },
    reject: { from: (s) => s === "interested" || s === "selected", to: "not_selected" },
  };
  const steps = (poster: string, post: string, member: string): Record<string, () => Promise<unknown>> => ({
    offer: () => offer(member, post), decline: () => decline(member, post), accept: () => accept(member, post),
    cancel: () => cancelBooking(member, post, member), select: () => selectMember(poster, post, member),
    invite: () => selectMember(poster, post, member, true), reject: () => rejectMember(poster, post, member),
  });
  it.each(Object.keys(allowed))("%s", async (step) => {
    const poster = await seedUser();
    for (const [from, byPoster] of cases) {
      const member = await seedUser();
      const post = await seedPost(poster.id, { peopleNeeded: 2 });
      if (from) await seedBooking(post, member.id, from, byPoster);
      const before = await snapshot();
      const result = await steps(poster.id, post.id, member.id)[step]();
      const ok = allowed[step].from(from, byPoster);
      expect([step, from, byPoster, result === null]).toEqual([step, from, byPoster, ok]);
      if (ok) expect((await booking(post.id, member.id)).status).toBe(allowed[step].to);
      else expect(await snapshot()).toEqual(before);
    }
  });
  it("nothing opens on past, cancelled, removed, filled or inactive posts", async () => {
    const [poster, gone, member, filler] = [await seedUser(), await seedUser(), await seedUser(), await seedUser()];
    await suspend(gone.id);
    const posts = {
      past: await seedPost(poster.id, { day: dayFromNow(-1) }), cancelled: await seedPost(poster.id, { status: "cancelled" }),
      removed: await seedPost(poster.id, { status: "removed" }), filled: await seedPost(poster.id), inactive: await seedPost(gone.id),
    };
    await seedBooking(posts.filled, filler.id, "confirmed");
    for (const [name, post] of Object.entries(posts)) {
      expect([name, await state(post.id)]).toEqual([name, name]);
      expect([name, await offer(member.id, post.id)]).toEqual([name, name === "filled" ? "err_req_filled" : "err_req_closed"]);
      expect([name, await selectMember(post.posterId, post.id, member.id, true)]).toEqual([name, name === "filled" ? "err_req_filled" : "err_req_closed"]);
      await seedBooking(post, member.id, "selected", true);
      expect([name, await accept(member.id, post.id)]).toEqual([name, name === "filled" ? "err_req_filled" : "err_req_closed"]);
    }
    expect((await listPending(member.id)).total).toBe(0);
  });
  it("own posts, other people's posts and unknown ids", async () => {
    const [poster, stranger, member] = [await seedUser(), await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    await seedBooking(post, member.id, "interested");
    const before = await snapshot();
    expect(await offer(poster.id, post.id)).toBe("err_req_closed");
    expect(await selectMember(poster.id, post.id, poster.id)).toBe("err_req_closed");
    for (const actor of [stranger.id, member.id]) {
      expect(await selectMember(actor, post.id, member.id)).toBe("err_req_closed");
      expect(await rejectMember(actor, post.id, member.id)).toBe("err_req_closed");
      expect(await closeRequirement(actor, post.id, "cancelled")).toBe("err_req_closed");
      expect(await getForCopy(actor, post.id)).toBeNull();
    }
    const unknown = crypto.randomUUID();
    for (const result of [offer(member.id, unknown), accept(member.id, unknown), decline(member.id, unknown), cancelBooking(member.id, unknown, member.id)]) {
      expect(await result).toBe("err_req_closed");
    }
    expect(await selectMember(poster.id, post.id, unknown, true)).toBe("err_not_found");
    expect(await snapshot()).toEqual(before);
  });
  it("booked days block offers, invitations and acceptance; unlisted people cannot be invited", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    await markDays(member.id, [post.day], "booked");
    expect(await offer(member.id, post.id)).toBe("err_day_booked");
    expect(await selectMember(poster.id, post.id, member.id, true)).toBe("err_member_booked");
    await seedBooking(post, member.id, "selected", true);
    expect(await accept(member.id, post.id)).toBe("err_day_booked");
    for (const unlisted of [await seedUser({ status: "pending" }), await seedUser({ status: "suspended" }), await seedUser({ role: "admin", categoryIds: [] })]) {
      expect(await selectMember(poster.id, post.id, unlisted.id, true)).toBe("err_not_found");
    }
  });
});

describe("suspending", () => {
  it("ends everything from today on, on both sides, tells the others and restores nothing", async () => {
    const [admin, target, other, worker] = [await seedUser({ role: "admin" }), await seedUser(), await seedUser({ categoryIds: [6] }), await seedUser({ categoryIds: [6] })];
    const days = [-2, 0, 5, 6, 7];
    const theirs = await Promise.all(days.map((d) => seedPost(other.id, { day: dayFromNow(d) })));
    const own = await Promise.all(days.map((d) => seedPost(target.id, { day: dayFromNow(d), peopleNeeded: 3 })));
    const status = ["confirmed", "confirmed", "confirmed", "interested", "selected"] as const;
    for (const [i, s] of status.entries()) {
      await seedBooking(theirs[i], target.id, s, s === "selected");
      await seedBooking(own[i], worker.id, s, s === "selected");
    }
    const [refused, declined] = [await seedPost(other.id), await seedPost(other.id)];
    await seedBooking(refused, target.id, "not_selected", true);
    await seedBooking(declined, target.id, "declined");
    await seedPost(target.id, { day: dayFromNow(8), status: "removed" });
    await markNotificationsSeen(other.id, new Date());
    await markNotificationsSeen(worker.id, new Date());
    expect(await setStatus(admin.id, target.id, "suspended", "x")).toBe(true);

    const check = async () => {
      for (const [i, d] of days.entries()) {
        const past = d < 0;
        expect([d, await booking(theirs[i].id, target.id)]).toMatchObject([d, { status: past ? "confirmed" : "cancelled", ...(past ? {} : { byPoster: false, seen: false }) }]);
        expect([d, await booking(own[i].id, worker.id)]).toMatchObject([d, { status: past ? "confirmed" : "cancelled", ...(past ? {} : { byPoster: true, seen: false }) }]);
      }
      const posts = (await db.select().from(requirements).where(eq(requirements.posterId, target.id))).sort((a, b) => a.day.localeCompare(b.day));
      expect(posts.map((p) => p.status)).toEqual(["open", "cancelled", "cancelled", "cancelled", "cancelled", "removed"]);
      expect((await booking(refused.id, target.id)).status).toBe("not_selected");
      expect((await booking(declined.id, target.id)).status).toBe("declined");
      for (const id of [target.id, worker.id]) expect(await getCalendar(id)).toEqual({ [dayFromNow(0)]: "available", [dayFromNow(5)]: "available" });
    };
    await check();
    expect(await countNotifications(other.id)).toBe(4);
    expect(await countNotifications(worker.id)).toBe(4);
    for (const i of [1, 2, 3, 4]) expect(await state(theirs[i].id)).toBe("open");
    expect(await setStatus(admin.id, target.id, "approved", null)).toBe(true);
    await check();
    expect(await offer(target.id, theirs[3].id)).toBeNull();
  });
  it("does nothing to bookings when the change of status itself is refused", async () => {
    const [admin, other, target] = [await seedUser({ role: "admin" }), await seedUser(), await seedUser({ role: "admin" })];
    const post = await seedPost(other.id);
    await seedBooking(post, target.id, "confirmed");
    const before = await snapshot();
    expect(await setStatus(admin.id, target.id, "suspended", "x")).toBe(false);
    expect(await snapshot()).toEqual(before);
  });
});

describe("closing and deleting", () => {
  it.each(["cancelled", "removed"] as const)("%s: every active booking ends and calendars are freed", async (how) => {
    const [admin, poster] = [await seedUser({ role: "admin" }), await seedUser()];
    const post = await seedPost(poster.id, { peopleNeeded: 5 });
    const members: Record<string, string> = {};
    for (const s of ["interested", "selected", "confirmed", "declined", "not_selected"] as const) {
      members[s] = (await seedUser()).id;
      await seedBooking(post, members[s], s);
    }
    expect(await closeRequirement(how === "removed" ? admin.id : poster.id, post.id, how)).toBeNull();
    expect(await state(post.id)).toBe(how);
    for (const s of ["interested", "selected", "confirmed"]) expect(await booking(post.id, members[s])).toMatchObject({ status: "cancelled", byPoster: true, seen: false });
    expect((await booking(post.id, members.declined)).status).toBe("declined");
    expect(await getCalendar(members.confirmed)).toEqual({ [post.day]: "available" });
    expect(await closeRequirement(poster.id, post.id, "cancelled")).toBe("err_req_closed");
    expect((await snapshot()).audit.map((a) => a.action)).toEqual(how === "removed" ? ["requirement_removed"] : []);
  });
  it("removed posts are visible only to the poster, admins and people with a booking", async () => {
    const [poster, member, stranger] = [await seedUser(), await seedUser(), await seedUser()];
    const post = await seedPost(poster.id, { status: "removed" });
    await seedBooking(post, member.id, "cancelled", true);
    const see = async (id: string, isAdmin = false) => !!(await getRequirement(post.id, { id, isAdmin }));
    expect([await see(poster.id), await see(member.id), await see(stranger.id, true), await see(stranger.id)]).toEqual([true, true, true, false]);
  });
  it("deleting a poster frees upcoming days; deleting a confirmed member opens the post", async () => {
    const [admin, poster, member, other] = [await seedUser({ role: "admin" }), await seedUser(), await seedUser(), await seedUser()];
    const [post, kept] = [await seedPost(poster.id), await seedPost(other.id, { day: dayFromNow(12) })];
    await seedBooking(post, member.id, "confirmed");
    await seedBooking(kept, member.id, "confirmed");
    await deleteMember(admin.id, poster.id);
    expect(await getCalendar(member.id)).toEqual({ [post.day]: "available", [kept.day]: "booked" });
    expect(await db.select().from(requirements)).toHaveLength(1);
    expect(await state(kept.id)).toBe("filled");
    await deleteMember(admin.id, member.id);
    expect(await state(kept.id)).toBe("open");
  });
  it("a day with a confirmed booking cannot be opened up in the calendar", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    await seedBooking(post, member.id, "confirmed");
    const before = await snapshot();
    expect(await markDays(member.id, [dayFromNow(1), post.day], "available")).toBe(false);
    expect(await markDays(member.id, [post.day], "clear")).toBe(false);
    expect(await snapshot()).toEqual(before);
    expect(await markDays(member.id, [post.day], "booked")).toBe(true);
    await cancelBooking(member.id, post.id, member.id);
    expect(await markDays(member.id, [post.day], "clear")).toBe(true);
  });
});

describe("what a viewer gets", () => {
  it("numbers only for the poster and for selected or confirmed members", async () => {
    const [poster, member, stranger, admin] = [await seedUser(), await seedUser(), await seedUser(), await seedUser({ role: "admin" })];
    const post = await seedPost(poster.id, { peopleNeeded: 2 });
    for (const status of ["interested", "selected", "confirmed", "declined", "not_selected", "cancelled"] as const) {
      await db.delete(bookings);
      await db.delete(calendarDays);
      await seedBooking(post, member.id, status);
      const view = async (id: string, isAdmin = false) => JSON.stringify(await getRequirement(post.id, { id, isAdmin }));
      expect(await view(poster.id)).toContain(member.mobile);
      const contact = status === "selected" || status === "confirmed";
      expect([status, (await view(member.id)).includes(poster.mobile)]).toEqual([status, contact]);
      for (const other of [await view(stranger.id), await view(admin.id, true)]) {
        expect(other).not.toContain(member.mobile);
        expect(other).not.toContain(poster.mobile);
        expect(other).not.toContain(member.id);
      }
    }
  });
  it("hides the numbers of suspended people on both sides", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id);
    await seedBooking(post, member.id, "confirmed");
    await suspend(member.id);
    expect((await getRequirement(post.id, { id: poster.id, isAdmin: false }))!.people[0]).toMatchObject({ mobile: null, active: false });
    await suspend(member.id, "approved");
    await suspend(poster.id);
    expect((await getRequirement(post.id, { id: member.id, isAdmin: false }))!.posterContact).toBeNull();
    expect(await cancelBooking(member.id, post.id, member.id)).toBeNull();
  });
});

describe("pending list", () => {
  it("puts matching work first, then the own city, then the date, with filters and pages", async () => {
    const [poster, member] = [await seedUser({ fullName: "P" }), await seedUser({ categoryIds: [2], profile: { cityId: 3 } })];
    const make = (note: string, categoryId: number, cityId: number, days: number) => seedPost(poster.id, { note, categoryId, cityId, day: dayFromNow(days) });
    await make("other work, own city", 1, 3, 1);
    await make("other work, other city", 1, 1, 1);
    await make("match, other city, soon", 2, 1, 2);
    await make("match, own city, late", 2, 3, 9);
    await make("match, own city, soon", 2, 3, 5);
    const notes = async (filter = {}) => (await listPending(member.id, filter)).rows.map((r) => r.note);
    expect(await notes()).toEqual(["match, own city, soon", "match, own city, late", "match, other city, soon", "other work, own city", "other work, other city"]);
    expect(await notes({ categoryId: 1, cityId: 3 })).toEqual(["other work, own city"]);
    expect(await notes({ day: dayFromNow(1) })).toEqual(["other work, own city", "other work, other city"]);
    for (let i = 0; i < 20; i++) await make("x", 3, 1, 20);
    const pages = [await listPending(member.id), await listPending(member.id, { page: 2 }), await listPending(member.id, { page: 99 })];
    expect(pages.map((p) => [p.rows.length, p.total, p.page])).toEqual([[20, 25, 1], [5, 25, 2], [5, 25, 2]]);
    expect(new Set([...pages[0].rows, ...pages[1].rows].map((r) => r.id)).size).toBe(25);
  });
  it("leaves out own posts and posts already dealt with, except after the member's own no", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    await seedPost(member.id);
    const expected: Record<string, boolean> = {};
    const ids: Record<string, string> = {};
    for (const s of ["interested", "selected", "declined", "not_selected", "cancelled"] as const) for (const byPoster of [false, true]) {
      const post = await seedPost(poster.id);
      await seedBooking(post, member.id, s, byPoster);
      ids[post.id] = `${s} ${byPoster}`;
      expected[`${s} ${byPoster}`] = !byPoster && (s === "declined" || s === "cancelled");
    }
    const shown = new Set((await listPending(member.id)).rows.map((r) => ids[r.id]));
    expect(Object.fromEntries(Object.keys(expected).map((k) => [k, shown.has(k)]))).toEqual(expected);
  });
  it("own lists: posts, jobs and posts to invite for", async () => {
    const [poster, member] = [await seedUser(), await seedUser()];
    const [open, past] = [await seedPost(poster.id), await seedPost(poster.id, { day: dayFromNow(-3) })];
    await seedBooking(open, member.id, "interested");
    expect((await listMyPosts(poster.id)).map((p) => [p.id, stateOf(p)])).toEqual([[open.id, "open"], [past.id, "past"]]);
    expect(await listMyJobs(poster.id)).toEqual([]);
    expect(await listMyPosts(member.id)).toEqual([]);
    expect(await listMyJobs(member.id)).toMatchObject([{ id: open.id, booking: "interested" }]);
    expect((await listInvitable(poster.id)).map((p) => p.id)).toEqual([open.id]);
  });
});

describe("bell", () => {
  const read = (id: string) => markNotificationsSeen(id, new Date());
  it("counts new matching posts until the page is opened", async () => {
    const [poster, member] = [await seedUser(), await seedUser({ categoryIds: [1] })];
    await seedPost(poster.id);
    await seedPost(poster.id, { categoryId: 2 });
    await seedPost(poster.id, { day: dayFromNow(-1) });
    await seedPost(member.id);
    expect(await countNotifications(member.id)).toBe(1);
    expect(await countNotifications(poster.id)).toBe(1);
    await read(member.id);
    expect(await countNotifications(member.id)).toBe(0);
    await seedPost(poster.id);
    expect(await countNotifications(member.id)).toBe(1);
  });
  it("counts only the other side's changes, once each, and keeps unanswered invitations", async () => {
    const [poster, member] = [await seedUser({ categoryIds: [6] }), await seedUser({ categoryIds: [5] })];
    const post = await seedPost(poster.id);
    const bells = async () => [await countNotifications(poster.id), await countNotifications(member.id)];
    await offer(member.id, post.id);
    expect(await bells()).toEqual([1, 0]);
    await read(poster.id);
    await selectMember(poster.id, post.id, member.id);
    expect(await bells()).toEqual([0, 1]);
    await read(member.id);
    expect(await bells()).toEqual([0, 1]);
    expect(await listAwaitingReply(member.id)).toHaveLength(1);
    await accept(member.id, post.id);
    expect(await bells()).toEqual([1, 0]);
    expect(await listUpdates(poster.id)).toMatchObject([{ booking: "confirmed", memberName: "Test Member" }]);
    await cancelBooking(poster.id, post.id, member.id);
    expect(await bells()).toEqual([0, 1]);
    await read(member.id);
    expect(await bells()).toEqual([0, 0]);
  });
  it("tells everyone when a post closes, keeps later changes unread and ignores past dates", async () => {
    const [poster, a, b] = [await seedUser({ categoryIds: [6] }), await seedUser({ categoryIds: [5] }), await seedUser({ categoryIds: [5] })];
    const post = await seedPost(poster.id, { peopleNeeded: 2 });
    await seedBooking(post, a.id, "confirmed");
    await seedBooking(post, b.id, "interested");
    const opened = new Date(Date.now() - 1);
    await new Promise((r) => setTimeout(r, 5));
    await closeRequirement(poster.id, post.id, "cancelled");
    await markNotificationsSeen(a.id, opened);
    expect([await countNotifications(a.id), await countNotifications(b.id)]).toEqual([1, 1]);
    const old = await seedPost(poster.id, { day: dayFromNow(-1) });
    await db.insert(bookings).values({ requirementId: old.id, memberId: b.id, day: old.day, status: "not_selected", byPoster: true });
    expect(await countNotifications(b.id)).toBe(1);
  });
});

describe("day boundaries in India", () => {
  it("a post is open until midnight in India, then past, and can no longer be accepted or cancelled", async () => {
    const [poster, a, b] = [await seedUser(), await seedUser(), await seedUser()];
    const post = await seedPost(poster.id, { day: "2027-02-28", peopleNeeded: 2 });
    await seedBooking(post, a.id, "selected", true);
    await seedBooking(post, b.id, "selected", true);
    setTime("2027-02-28T18:29:30Z");
    expect(await state(post.id)).toBe("open");
    expect(await accept(a.id, post.id)).toBeNull();
    setTime("2027-02-28T18:30:30Z");
    expect(await state(post.id)).toBe("past");
    expect(await accept(b.id, post.id)).toBe("err_req_closed");
    expect(await cancelBooking(a.id, post.id, a.id)).toBe("err_req_closed");
    expect(await closeRequirement(poster.id, post.id, "cancelled")).toBe("err_req_closed");
    expect((await listPending(b.id)).total).toBe(0);
    expect(await countNotifications(b.id)).toBe(0);
  });
  it("a booking can be cancelled on the day itself", async () => {
    const [poster, a] = [await seedUser(), await seedUser()];
    const post = await seedPost(poster.id, { day: "2027-02-28" });
    setTime("2027-02-27T18:30:30Z");
    await seedBooking(post, a.id, "confirmed");
    expect(await cancelBooking(a.id, post.id, a.id)).toBeNull();
  });
});

it("stays quick with 500 members and 300 open posts", { timeout: 60_000 }, async () => {
  await db.execute(`
    with u as (insert into users (mobile, password_hash, status) select (7000000000 + n)::text, 'x', 'approved' from generate_series(1, 500) n returning id, mobile),
    p as (insert into profiles (user_id, full_name, city_id) select id, 'Member ' || mobile, right(mobile, 3)::int % 29 + 1 from u)
    insert into member_categories select id, right(mobile, 3)::int % 6 + 1 from u`);
  await db.execute(`insert into requirements (poster_id, day, category_id, city_id, people_needed)
    select id, '${dayFromNow(1)}'::date + right(mobile, 3)::int % 60, right(mobile, 3)::int % 6 + 1, right(mobile, 3)::int % 29 + 1, 3
    from users where right(mobile, 3)::int between 1 and 300`);
  await db.execute(`insert into bookings (requirement_id, member_id, day, status, by_poster)
    select r.id, u.id, r.day, (array['interested', 'selected', 'declined', 'not_selected'])[1 + right(u.mobile, 3)::int % 4]::booking_status, right(u.mobile, 1)::int % 2 = 0
    from requirements r join users u on (right(u.mobile, 3)::int + extract(doy from r.day)::int) % 25 = 0 and u.id <> r.poster_id`);
  await db.execute("analyze users, profiles, member_categories, requirements, bookings, calendar_days");
  const [{ id }] = await db.select({ id: users.id }).from(users).where(eq(users.mobile, "7000000007"));
  const work: Record<string, () => Promise<unknown>> = {
    bell: () => countNotifications(id), pending: () => listPending(id), "last page": () => listPending(id, { page: 15 }),
    updates: () => listUpdates(id), "my posts": () => listMyPosts(id), "my jobs": () => listMyJobs(id), "mark read": () => markNotificationsSeen(id, new Date()),
  };
  await countNotifications(id);
  for (const [name, run] of Object.entries(work)) {
    const start = performance.now();
    await run();
    const ms = Math.round(performance.now() - start);
    console.log(`${name}: ${ms} ms`);
    expect([name, ms < 500]).toEqual([name, true]);
  }
});
