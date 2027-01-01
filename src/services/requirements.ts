import { and, asc, count, desc, eq, gte, inArray, isNull, lte, ne, or, type SQL, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db, inTurn, isUniqueViolation, type Tx } from "@/db";
import {
  auditLog, bookings, calendarDays, categories, cities, profiles, requirements, users,
} from "@/db/schema";
import { today } from "@/lib/calendar";
import type { MessageKey } from "@/lib/dictionary";
import type { RequirementInput } from "@/lib/validation";
import { freeDays } from "./calendar";
import { isListed } from "./directory";
import { getChoices } from "./lists";

export type BookingStatus = (typeof bookings.$inferSelect)["status"];
type Result = MessageKey | null;

const PER_PAGE = 20;
const MAX_PEOPLE_PER_POST = 100;

/** Suspended members do not hold a place. */
const confirmedCount = sql<number>`(
  select count(*)::int from bookings b join users bu on bu.id = b.member_id
  where b.requirement_id = "requirements"."id" and b.status = 'confirmed' and bu.status = 'approved'
)`;

const summary = {
  id: requirements.id,
  posterId: requirements.posterId,
  posterName: profiles.fullName,
  day: requirements.day,
  category: { nameEn: categories.nameEn, nameGu: categories.nameGu },
  city: { nameEn: cities.nameEn, nameGu: cities.nameGu },
  area: requirements.area,
  peopleNeeded: requirements.peopleNeeded,
  confirmed: confirmedCount,
  note: requirements.note,
  status: requirements.status,
  posterStatus: users.status,
};

const selectSummary = () => db.select(summary).from(requirements)
  .innerJoin(users, eq(users.id, requirements.posterId))
  .innerJoin(profiles, eq(profiles.userId, requirements.posterId))
  .innerJoin(categories, eq(categories.id, requirements.categoryId))
  .innerJoin(cities, eq(cities.id, requirements.cityId));

export type Requirement = Awaited<ReturnType<typeof selectSummary>>[number];

export type RequirementState = "open" | "filled" | "past" | "cancelled" | "removed" | "inactive";
export function stateOf(r: Pick<Requirement, "status" | "day" | "confirmed" | "peopleNeeded" | "posterStatus">): RequirementState {
  if (r.status !== "open") return r.status;
  if (r.posterStatus !== "approved") return "inactive";
  if (r.day < today()) return "past";
  return r.confirmed >= r.peopleNeeded ? "filled" : "open";
}

const isPending = () => and(
  eq(requirements.status, "open"), gte(requirements.day, today()), eq(users.status, "approved"),
  sql`${confirmedCount} < ${requirements.peopleNeeded}`,
);

const matchesWork = (userId: string) => sql<boolean>`exists (
  select 1 from member_categories mc where mc.user_id = ${userId} and mc.category_id = ${requirements.categoryId}
)`;
const matchesCity = (userId: string) => sql<boolean>`coalesce(${requirements.cityId} = (
  select p.city_id from profiles p where p.user_id = ${userId}
), false)`;

/** Posts by others that this member has not dealt with yet. The rest are under "My jobs". */
const isNewTo = (userId: string) => and(ne(requirements.posterId, userId), sql`not exists (
  select 1 from bookings b where b.requirement_id = ${requirements.id} and b.member_id = ${userId}
  and (b.by_poster or b.status not in ('declined', 'cancelled'))
)`);

/** Other people's posts that still need someone, the best matches for this member first. */
export async function listPending(
  userId: string, filter: { categoryId?: number; cityId?: number; day?: string; page?: number; perPage?: number } = {},
) {
  const where = and(
    isPending(), isNewTo(userId),
    filter.categoryId ? eq(requirements.categoryId, filter.categoryId) : undefined,
    filter.cityId ? eq(requirements.cityId, filter.cityId) : undefined,
    filter.day ? eq(requirements.day, filter.day) : undefined,
  );
  const [{ total }] = await db.select({ total: count() }).from(requirements)
    .innerJoin(users, eq(users.id, requirements.posterId)).where(where);
  const perPage = filter.perPage ?? PER_PAGE;
  const pages = Math.max(1, Math.ceil(total / perPage));
  const page = Math.min(filter.page ?? 1, pages);
  const rows = await db.select({ ...summary, matches: matchesWork(userId) }).from(requirements)
    .innerJoin(users, eq(users.id, requirements.posterId))
    .innerJoin(profiles, eq(profiles.userId, requirements.posterId))
    .innerJoin(categories, eq(categories.id, requirements.categoryId))
    .innerJoin(cities, eq(cities.id, requirements.cityId))
    .where(where)
    .orderBy(desc(matchesWork(userId)), desc(matchesCity(userId)), asc(requirements.day), asc(requirements.createdAt), asc(requirements.id))
    .limit(perPage).offset((page - 1) * perPage);
  return { rows, total, page, pages };
}

/** Everyone's names and numbers in `people` are for the poster only; other viewers get just their own row. */
export async function getRequirement(id: string, viewer: { id: string; isAdmin: boolean }) {
  const [requirement] = await selectSummary().where(eq(requirements.id, id));
  if (!requirement) return null;
  const isPoster = requirement.posterId === viewer.id;
  const [mine] = await db.select({ id: bookings.id, status: bookings.status, byPoster: bookings.byPoster })
    .from(bookings).where(and(eq(bookings.requirementId, id), eq(bookings.memberId, viewer.id)));
  if (requirement.status === "removed" && !isPoster && !viewer.isAdmin && !mine) return null;

  const people = !isPoster ? [] : await db
    .select({
      bookingId: bookings.id,
      memberId: users.id,
      status: bookings.status,
      byPoster: bookings.byPoster,
      fullName: profiles.fullName,
      active: sql<boolean>`${users.status} = 'approved'`,
      // A suspended member's number is not shown to anybody.
      mobile: sql<string | null>`case when ${users.status} = 'approved' then ${users.mobile} end`,
    })
    .from(bookings)
    .innerJoin(users, eq(users.id, bookings.memberId))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(bookings.requirementId, id))
    .orderBy(asc(bookings.status), asc(profiles.fullName));

  // The chosen member needs to reach the poster.
  const [posterContact] = mine && (mine.status === "selected" || mine.status === "confirmed") && requirement.posterStatus === "approved"
    ? await db.select({ mobile: users.mobile }).from(users)
     .where(eq(users.id, requirement.posterId))
    : [];
  return { ...requirement, state: stateOf(requirement), isPoster, mine: mine ?? null, people, posterContact: posterContact ?? null };
}

export async function listMyPosts(userId: string) {
  return selectSummary().where(eq(requirements.posterId, userId))
    .orderBy(desc(requirements.day), desc(requirements.createdAt)).limit(100);
}

export async function listMyJobs(userId: string) {
  return db.select({ ...summary, booking: bookings.status }).from(bookings)
    .innerJoin(requirements, eq(requirements.id, bookings.requirementId))
    .innerJoin(users, eq(users.id, requirements.posterId))
    .innerJoin(profiles, eq(profiles.userId, requirements.posterId))
    .innerJoin(categories, eq(categories.id, requirements.categoryId))
    .innerJoin(cities, eq(cities.id, requirements.cityId))
    .where(eq(bookings.memberId, userId)).orderBy(desc(requirements.day), desc(bookings.updatedAt)).limit(100);
}

/** This member's posts that can still take people, for the invite form. */
export async function listInvitable(userId: string) {
  return selectSummary().where(and(eq(requirements.posterId, userId), isPending()))
    .orderBy(asc(requirements.day)).limit(50);
}

/** The values to start a copy with. Only for the member's own posts. */
export async function getForCopy(userId: string, id: string) {
  const [row] = await db.select().from(requirements)
    .where(and(eq(requirements.id, id), eq(requirements.posterId, userId)));
  return row ?? null;
}

export async function createRequirement(
  userId: string, input: RequirementInput,
): Promise<{ id: string } | { field: string; error: MessageKey }> {
  if (!(await getChoices("categories")).some((c) => c.id === input.categoryId)) return { field: "categoryId", error: "err_required" };
  if (!(await getChoices("cities")).some((c) => c.id === input.cityId)) return { field: "cityId", error: "err_city" };
  const [row] = await db.insert(requirements).values({ posterId: userId, ...input, createdAt: new Date() })
    .returning({ id: requirements.id });
  return row;
}

// Every change below runs inTurn(), so what it has read cannot change before it writes.

async function readRequirement(tx: Tx, id: string) {
  const [row] = await tx.select().from(requirements).where(eq(requirements.id, id));
  if (!row) return null;
  const [extra] = await tx.select({ confirmed: confirmedCount, posterStatus: users.status }).from(requirements)
    .innerJoin(users, eq(users.id, requirements.posterId)).where(eq(requirements.id, id));
  return { ...row, ...extra };
}

async function readBooking(tx: Tx, requirementId: string, memberId: string) {
  const [row] = await tx.select().from(bookings)
    .where(and(eq(bookings.requirementId, requirementId), eq(bookings.memberId, memberId)));
  return row;
}

const isBookedOn = async (tx: Tx, userId: string, day: string) => {
  const [row] = await tx.select({ status: calendarDays.status }).from(calendarDays)
    .where(and(eq(calendarDays.userId, userId), eq(calendarDays.day, day)));
  return row?.status === "booked";
};

const change = (tx: Tx, id: string, status: BookingStatus, byPoster: boolean) =>
  tx.update(bookings).set({ status, byPoster, seen: false, updatedAt: new Date() }).where(eq(bookings.id, id));

const closed = (state: RequirementState): Result =>
  state === "open" ? null : state === "filled" ? "err_req_filled" : "err_req_closed";

/** "I'm interested". Possible again after the member's own no, but not after the poster's. */
export async function offer(userId: string, requirementId: string): Promise<Result> {
  return inTurn(async (tx) => {
    const requirement = await readRequirement(tx, requirementId);
    if (!requirement || requirement.posterId === userId) return "err_req_closed";
    const problem = closed(stateOf(requirement));
    if (problem) return problem;
    if (await isBookedOn(tx, userId, requirement.day)) return "err_day_booked";
    const existing = await readBooking(tx, requirementId, userId);
    if (!existing) {
      const [{ total }] = await tx.select({ total: count() }).from(bookings).where(eq(bookings.requirementId, requirementId));
      if (total >= MAX_PEOPLE_PER_POST) return "err_req_filled";
      await tx.insert(bookings).values({
        requirementId, memberId: userId, day: requirement.day, status: "interested", byPoster: false, updatedAt: new Date(),
      });
      return null;
    }
    if (existing.byPoster || (existing.status !== "declined" && existing.status !== "cancelled")) return "err_changed";
    await change(tx, existing.id, "interested", false);
    return null;
  });
}

/** Withdraws an offer or refuses an invitation. */
export async function decline(userId: string, requirementId: string): Promise<Result> {
  return inTurn(async (tx) => {
    if (!(await readRequirement(tx, requirementId))) return "err_req_closed";
    const booking = await readBooking(tx, requirementId, userId);
    if (booking?.status !== "interested" && booking?.status !== "selected") return "err_changed";
    await change(tx, booking.id, "declined", false);
    return null;
  });
}

/** The selected member says yes. Takes a place, fills the calendar and withdraws their other offers for the day. */
export async function accept(userId: string, requirementId: string): Promise<Result> {
  try {
    return await inTurn(async (tx) => {
      const requirement = await readRequirement(tx, requirementId);
      if (!requirement) return "err_req_closed";
      const booking = await readBooking(tx, requirementId, userId);
      if (booking?.status !== "selected") return "err_changed";
      const problem = closed(stateOf(requirement));
      if (problem) return problem;
      if (await isBookedOn(tx, userId, requirement.day)) return "err_day_booked";
      await change(tx, booking.id, "confirmed", false);
      await tx.insert(calendarDays).values({ userId, day: requirement.day, status: "booked" })
        .onConflictDoUpdate({ target: [calendarDays.userId, calendarDays.day], set: { status: "booked" } });
      await tx.update(bookings).set({ status: "declined", byPoster: false, seen: false, updatedAt: new Date() })
        .where(and(eq(bookings.memberId, userId), eq(bookings.day, requirement.day), inArray(bookings.status, ["interested", "selected"])));
      return null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "err_day_booked";
    throw error;
  }
}

/** The poster chooses somebody who offered or, with `invite`, a listed member who has not. */
export async function selectMember(posterId: string, requirementId: string, memberId: string, invite = false): Promise<Result> {
  return inTurn(async (tx) => {
    const requirement = await readRequirement(tx, requirementId);
    if (!requirement || requirement.posterId !== posterId || memberId === posterId) return "err_req_closed";
    const problem = closed(stateOf(requirement));
    if (problem) return problem;
    const existing = await readBooking(tx, requirementId, memberId);
    const [member] = await tx.select({ id: users.id }).from(users)
      .where(and(eq(users.id, memberId), existing ? eq(users.status, "approved") : isListed()));
    if (!member) return "err_not_found";
    if (await isBookedOn(tx, memberId, requirement.day)) return "err_member_booked";
    if (!existing) {
      // Invitations have their own limit, see postBookingAction.
      if (!invite) return "err_changed";
      const [{ total }] = await tx.select({ total: count() }).from(bookings).where(eq(bookings.requirementId, requirementId));
      if (total >= MAX_PEOPLE_PER_POST) return "err_req_filled";
      await tx.insert(bookings).values({
        requirementId, memberId, day: requirement.day, status: "selected", byPoster: true, updatedAt: new Date(),
      });
      return null;
    }
    // A member's own no is final for the poster, so nobody can be pestered with invitations.
    const mayChange = existing.status === "interested"
      || (existing.byPoster && (existing.status === "not_selected" || existing.status === "cancelled"));
    if (!mayChange) return existing.status === "declined" || existing.status === "cancelled" ? "err_member_declined" : "err_changed";
    await change(tx, existing.id, "selected", true);
    return null;
  });
}

export async function rejectMember(posterId: string, requirementId: string, memberId: string): Promise<Result> {
  return inTurn(async (tx) => {
    const requirement = await readRequirement(tx, requirementId);
    if (!requirement || requirement.posterId !== posterId) return "err_req_closed";
    const booking = await readBooking(tx, requirementId, memberId);
    if (booking?.status !== "interested" && booking?.status !== "selected") return "err_changed";
    await change(tx, booking.id, "not_selected", true);
    return null;
  });
}

/** Either side cancels a confirmed booking, up to and including the day itself. */
export async function cancelBooking(actorId: string, requirementId: string, memberId: string): Promise<Result> {
  return inTurn(async (tx) => {
    const requirement = await readRequirement(tx, requirementId);
    if (!requirement || (actorId !== requirement.posterId && actorId !== memberId)) return "err_req_closed";
    if (requirement.day < today()) return "err_req_closed";
    const booking = await readBooking(tx, requirementId, memberId);
    if (booking?.status !== "confirmed") return "err_changed";
    await change(tx, booking.id, "cancelled", actorId === requirement.posterId);
    await freeDays(tx, [booking]);
    return null;
  });
}

/** Cancels every booking still in play that matches `which`, and frees the confirmed days. */
async function cancelActive(tx: Tx, which: SQL, byPoster: boolean) {
  const confirmed = await tx.select({ memberId: bookings.memberId, day: bookings.day }).from(bookings)
    .where(and(which, eq(bookings.status, "confirmed")));
  await tx.update(bookings).set({ status: "cancelled", byPoster, seen: false, updatedAt: new Date() })
    .where(and(which, inArray(bookings.status, ["interested", "selected", "confirmed"])));
  await freeDays(tx, confirmed);
}

/**
 * For a suspension: ends the member's upcoming bookings and posts, so the people involved are told
 * and nobody's place or calendar depends on an account that may come back later.
 */
export async function endAllWork(tx: Tx, userId: string) {
  await cancelActive(tx, and(eq(bookings.memberId, userId), gte(bookings.day, today()))!, false);
  const posts = await tx.update(requirements).set({ status: "cancelled" })
    .where(and(eq(requirements.posterId, userId), eq(requirements.status, "open"), gte(requirements.day, today())))
    .returning({ id: requirements.id });
  if (posts.length) await cancelActive(tx, inArray(bookings.requirementId, posts.map((r) => r.id)), true);
}

/** The poster cancels a post, or an admin removes it. Everyone involved is told and free again. */
export async function closeRequirement(
  actorId: string, requirementId: string, status: "cancelled" | "removed",
): Promise<Result> {
  return inTurn(async (tx) => {
    const requirement = await readRequirement(tx, requirementId);
    if (!requirement || (status === "cancelled" && requirement.posterId !== actorId)) return "err_req_closed";
    if (requirement.status !== "open" || (status === "cancelled" && requirement.day < today())) return "err_req_closed";
    await tx.update(requirements).set({ status }).where(eq(requirements.id, requirementId));
    if (requirement.day >= today()) await cancelActive(tx, eq(bookings.requirementId, requirementId), true);
    if (status === "removed") {
      await tx.insert(auditLog).values({ actorId, targetId: requirement.posterId, action: "requirement_removed" });
    }
    return null;
  });
}

/** Changes the other side made: by the poster on my jobs, by members on my posts. */
const addressedTo = (userId: string): SQL => or(
  and(eq(bookings.memberId, userId), eq(bookings.byPoster, true)),
  and(eq(requirements.posterId, userId), eq(bookings.byPoster, false)),
)!;

/** Invitations this member still has to answer. */
const awaitsReply = (userId: string) => and(eq(bookings.memberId, userId), eq(bookings.status, "selected"), isPending());

export async function listUpdates(userId: string) {
  const member = alias(profiles, "member_profile");
  return db.select({
    ...summary, bookingId: bookings.id, booking: bookings.status, memberName: member.fullName,
    updatedAt: bookings.updatedAt,
  }).from(bookings)
    .innerJoin(requirements, eq(requirements.id, bookings.requirementId))
    .innerJoin(users, eq(users.id, requirements.posterId))
    .innerJoin(profiles, eq(profiles.userId, requirements.posterId))
    .innerJoin(member, eq(member.userId, bookings.memberId))
    .innerJoin(categories, eq(categories.id, requirements.categoryId))
    .innerJoin(cities, eq(cities.id, requirements.cityId))
    .where(and(addressedTo(userId), gte(bookings.day, today())))
    .orderBy(desc(bookings.updatedAt)).limit(50);
}

export async function listAwaitingReply(userId: string) {
  return db.select(summary).from(bookings)
    .innerJoin(requirements, eq(requirements.id, bookings.requirementId))
    .innerJoin(users, eq(users.id, requirements.posterId))
    .innerJoin(profiles, eq(profiles.userId, requirements.posterId))
    .innerJoin(categories, eq(categories.id, requirements.categoryId))
    .innerJoin(cities, eq(cities.id, requirements.cityId))
    .where(awaitsReply(userId)).orderBy(asc(requirements.day)).limit(50);
}

/** The number on the bell: unread changes, unanswered invitations, and new posts for this member's work. */
export async function countNotifications(userId: string): Promise<number> {
  const [[changes], [posts]] = await Promise.all([
    db.select({ total: count() }).from(bookings)
      .innerJoin(requirements, eq(requirements.id, bookings.requirementId))
      .innerJoin(users, eq(users.id, requirements.posterId))
      .where(and(gte(bookings.day, today()), or(and(addressedTo(userId), eq(bookings.seen, false)), awaitsReply(userId)))),
    db.select({ total: count() }).from(requirements)
      .innerJoin(users, eq(users.id, requirements.posterId))
      .where(and(isPending(), isNewTo(userId), matchesWork(userId), or(
        sql`(select u.notifications_seen_at from users u where u.id = ${userId}) is null`,
        sql`${requirements.createdAt} > (select u.notifications_seen_at from users u where u.id = ${userId})`,
      ))),
  ]);
  return changes.total + posts.total;
}

/** Marks everything up to `until` as read, so a change that arrives meanwhile stays unread. */
export async function markNotificationsSeen(userId: string, until: Date) {
  await inTurn(async (tx) => {
    await tx.update(users).set({ notificationsSeenAt: until })
      .where(and(eq(users.id, userId), or(isNull(users.notificationsSeenAt), lte(users.notificationsSeenAt, until))));
    const mine = tx.select({ id: bookings.id }).from(bookings)
      .innerJoin(requirements, eq(requirements.id, bookings.requirementId))
      .where(and(addressedTo(userId), eq(bookings.seen, false), lte(bookings.updatedAt, until)));
    await tx.update(bookings).set({ seen: true }).where(inArray(bookings.id, mine));
  });
}
