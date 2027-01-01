import { and, count, desc, eq, gte, ilike, inArray, or, type SQL } from "drizzle-orm";
import { db, inTurn, isUniqueViolation, type Tx } from "@/db";
import {
  auditLog, bookings, cities, memberCategories, portfolio, profilePhotos, profiles, requirements, sessions, users,
} from "@/db/schema";
import type { MessageKey } from "@/lib/dictionary";
import { today } from "@/lib/calendar";
import { hashPassword, temporaryPassword, temporaryPasswordExpiry, verifyPassword } from "@/lib/password";
import { normalizeMobile, type ProfileInput, type RegisterInput } from "@/lib/validation";
import { freeDays } from "./calendar";
import { isListed } from "./directory";
import { getChoices } from "./lists";
import { deleteFiles, markUnused } from "./portfolio";
import { endAllWork } from "./requirements";

export type Status = (typeof users.$inferSelect)["status"];
type Problem = { field: string; error: MessageKey };

const log = (tx: Tx, actorId: string, targetId: string, action: string, detail?: string) =>
  tx.insert(auditLog).values({ actorId, targetId, action, detail });

/** The city and categories must be offered to this member, not merely exist. */
async function checkChoices(
  input: { cityId: number; categoryIds: number[] },
  current?: { cityId: number | null; categoryIds: number[] },
): Promise<Problem | null> {
  const cityChoices = await getChoices("cities", current?.cityId ? [current.cityId] : []);
  if (!cityChoices.some((c) => c.id === input.cityId)) return { field: "cityId", error: "err_city" };
  const categoryIds = (await getChoices("categories", current?.categoryIds)).map((c) => c.id);
  if (!input.categoryIds.every((id) => categoryIds.includes(id))) {
    return { field: "categoryIds", error: "err_category" };
  }
  return null;
}

export async function registerMember(input: RegisterInput): Promise<{ userId: string } | Problem> {
  const problem = await checkChoices(input);
  if (problem) return problem;
  const passwordHash = await hashPassword(input.password);
  try {
    const userId = await db.transaction(async (tx) => {
      const [user] = await tx.insert(users)
        .values({ mobile: input.mobile, passwordHash, consentAt: new Date() })
        .returning({ id: users.id });
      await tx.insert(profiles).values({
        userId: user.id,
        fullName: input.fullName,
        email: input.email,
        cityId: input.cityId,
      });
      await tx.insert(memberCategories)
        .values(input.categoryIds.map((categoryId) => ({ userId: user.id, categoryId })));
      return user.id;
    });
    return { userId };
  } catch (error) {
    if (isUniqueViolation(error)) return { field: "mobile", error: "err_mobile_taken" };
    throw error;
  }
}

/** Suspension and expiry are reported only after the right password, so they cannot be probed. */
export async function checkLogin(mobile: string, password: string) {
  const [user] = await db.select().from(users).where(eq(users.mobile, mobile));
  if (!(await verifyPassword(user?.passwordHash, password))) return { error: "err_login" as const };
  if (user.status === "suspended") return { error: "err_suspended" as const };
  if (user.temporaryPasswordExpiresAt && user.temporaryPasswordExpiresAt <= new Date()) {
    return { error: "err_temporary_expired" as const };
  }
  return { user: { id: user.id, role: user.role } };
}

/** Changes the password and ends every session of this user. Returns false if `current` is wrong. */
export async function changePassword(userId: string, current: string, next: string) {
  const [user] = await db.select({ passwordHash: users.passwordHash }).from(users).where(eq(users.id, userId));
  if (!user || !(await verifyPassword(user.passwordHash, current))) return false;
  const passwordHash = await hashPassword(next);
  return db.transaction(async (tx) => {
    // Matching the old hash stops this from overwriting a reset an admin made in the meantime.
    const changed = await tx.update(users).set({ passwordHash, mustChangePassword: false, temporaryPasswordExpiresAt: null })
      .where(and(eq(users.id, userId), eq(users.passwordHash, user.passwordHash)))
      .returning({ id: users.id });
    if (!changed.length) return false;
    await tx.delete(sessions).where(eq(sessions.userId, userId));
    return true;
  });
}

/** Never includes the password hash. */
export async function getMember(userId: string) {
  const [row] = await db
    .select({
      id: users.id,
      mobile: users.mobile,
      role: users.role,
      status: users.status,
      statusReason: users.statusReason,
      createdAt: users.createdAt,
      profile: profiles,
      city: cities,
      photoAt: profilePhotos.updatedAt,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .leftJoin(cities, eq(cities.id, profiles.cityId))
    .leftJoin(profilePhotos, eq(profilePhotos.userId, users.id))
    .where(eq(users.id, userId));
  if (!row) return null;
  const picked = await db.select({ id: memberCategories.categoryId }).from(memberCategories)
    .where(eq(memberCategories.userId, userId));
  return { ...row, categoryIds: picked.map((c) => c.id) };
}
export type Member = NonNullable<Awaited<ReturnType<typeof getMember>>>;

/** `actorId` is set when an admin edits somebody else's profile. */
export async function updateProfile(
  userId: string, input: ProfileInput, actorId?: string,
): Promise<Problem | null> {
  const member = await getMember(userId);
  if (!member) return { field: "form", error: "err_not_found" };
  const problem = await checkChoices(input, {
    cityId: member.profile.cityId, categoryIds: member.categoryIds,
  });
  if (problem) return problem;
  const { categoryIds, ...fields } = input;
  await inTurn(async (tx) => {
    await tx.update(profiles)
      .set({ ...fields, updatedAt: new Date() })
      .where(eq(profiles.userId, userId));
    await tx.delete(memberCategories).where(eq(memberCategories.userId, userId));
    await tx.insert(memberCategories).values(categoryIds.map((categoryId) => ({ userId, categoryId })));
    if (actorId) await log(tx, actorId, userId, "profile_edited");
    // Approved members could otherwise pass themselves off as somebody else without a trace.
    else if (fields.fullName !== member.profile.fullName) {
      await log(tx, userId, userId, "name_changed", `${member.profile.fullName} → ${fields.fullName}`);
    }
  });
  return null;
}

export async function savePhoto(userId: string, data: Buffer) {
  const updatedAt = new Date();
  await db.insert(profilePhotos).values({ userId, data, updatedAt })
    .onConflictDoUpdate({ target: profilePhotos.userId, set: { data, updatedAt } });
}

/** `actorId` is set when an admin removes somebody else's photo. */
export async function removePhoto(userId: string, actorId?: string) {
  await db.transaction(async (tx) => {
    await tx.delete(profilePhotos).where(eq(profilePhotos.userId, userId));
    if (actorId) await log(tx, actorId, userId, "photo_removed");
  });
}

export async function getPhoto(userId: string) {
  const [photo] = await db.select({ data: profilePhotos.data }).from(profilePhotos)
    .where(eq(profilePhotos.userId, userId));
  return photo?.data ?? null;
}

/** The photo of a member who appears in the directory, for other approved members. */
export async function getListedPhoto(userId: string) {
  const [photo] = await db.select({ data: profilePhotos.data }).from(profilePhotos)
    .innerJoin(users, eq(users.id, profilePhotos.userId))
    .where(and(eq(profilePhotos.userId, userId), isListed()));
  return photo?.data ?? null;
}

export const PAGE_SIZE = 20;

export async function listMembers(filter: { status?: Status; query?: string; page: number }) {
  const conditions: (SQL | undefined)[] = [eq(users.role, "member")];
  if (filter.status) conditions.push(eq(users.status, filter.status));
  if (filter.query) {
    const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
    const mobile = normalizeMobile(filter.query) ?? filter.query;
    conditions.push(or(ilike(profiles.fullName, like(filter.query)), ilike(users.mobile, like(mobile))));
  }
  const where = and(...conditions);
  const [{ total }] = await db.select({ total: count() }).from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id)).where(where);
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(filter.page, pages);
  const rows = await db
    .select({
      id: users.id,
      mobile: users.mobile,
      status: users.status,
      createdAt: users.createdAt,
      fullName: profiles.fullName,
      city: cities,
      photoAt: profilePhotos.updatedAt,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .leftJoin(cities, eq(cities.id, profiles.cityId))
    .leftJoin(profilePhotos, eq(profilePhotos.userId, users.id))
    .where(where)
    .orderBy(desc(users.createdAt), desc(users.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  return { rows, total, page, pages };
}

export async function countByStatus() {
  const rows = await db.select({ status: users.status, total: count() }).from(users)
    .where(eq(users.role, "member")).groupBy(users.status);
  const totals: Record<Status, number> = { pending: 0, approved: 0, rejected: 0, suspended: 0 };
  for (const row of rows) totals[row.status] = row.total;
  return totals;
}

// Everything below is for admins and only ever touches accounts with the role "member",
// so one admin cannot lock out or take over another.
const memberOnly = (id: string) => and(eq(users.id, id), eq(users.role, "member"));

const allowedFrom = {
  approved: ["pending", "rejected", "suspended"],
  rejected: ["pending"],
  suspended: ["approved"],
} satisfies Record<string, Status[]>;
export type NewStatus = keyof typeof allowedFrom;

export async function setStatus(actorId: string, id: string, status: NewStatus, reason: string | null) {
  return inTurn(async (tx) => {
    const changed = await tx.update(users)
      .set({ status, statusReason: status === "approved" ? null : reason })
      .where(and(memberOnly(id), inArray(users.status, allowedFrom[status])))
      .returning({ id: users.id });
    if (!changed.length) return false;
    if (status === "suspended") {
      await tx.delete(sessions).where(eq(sessions.userId, id));
      await endAllWork(tx, id);
    }
    // Approval requires the admin to confirm the phone call, see setStatusAction.
    await log(tx, actorId, id, `status_${status}`, status === "approved" ? "number confirmed by phone" : undefined);
    return true;
  });
}

export async function resetPassword(actorId: string, id: string) {
  const password = temporaryPassword();
  const passwordHash = await hashPassword(password);
  return inTurn(async (tx) => {
    const changed = await tx.update(users)
      .set({ passwordHash, mustChangePassword: true, temporaryPasswordExpiresAt: temporaryPasswordExpiry() })
      .where(memberOnly(id)).returning({ id: users.id });
    if (!changed.length) return null;
    await tx.delete(sessions).where(eq(sessions.userId, id));
    await log(tx, actorId, id, "password_reset");
    return password;
  });
}

export async function changeMobile(actorId: string, id: string, mobile: string): Promise<MessageKey | null> {
  try {
    return await inTurn(async (tx) => {
      const changed = await tx.update(users).set({ mobile }).where(memberOnly(id)).returning({ id: users.id });
      if (!changed.length) return "err_not_found";
      await tx.delete(sessions).where(eq(sessions.userId, id));
      await log(tx, actorId, id, "mobile_changed");
      return null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "err_mobile_taken";
    throw error;
  }
}

export async function deleteMember(actorId: string, id: string) {
  const photos = await inTurn(async (tx) => {
    // People this member had booked are free again on those days.
    const booked = await tx.select({ memberId: bookings.memberId, day: bookings.day }).from(bookings)
      .innerJoin(requirements, eq(requirements.id, bookings.requirementId))
      .innerJoin(users, eq(users.id, requirements.posterId))
      .where(and(memberOnly(id), eq(bookings.status, "confirmed"), gte(bookings.day, today())));
    await freeDays(tx, booked);
    const files = await tx.select({ id: portfolio.id }).from(portfolio)
      .where(and(eq(portfolio.userId, id), eq(portfolio.kind, "photo")));
    const deleted = await tx.delete(users).where(memberOnly(id)).returning({ id: users.id });
    if (!deleted.length) return null;
    const photoIds = files.map((f) => f.id);
    await markUnused(tx, photoIds);
    // Details can hold personal data such as earlier names.
    await tx.update(auditLog).set({ detail: null }).where(eq(auditLog.targetId, id));
    await log(tx, actorId, id, "member_deleted");
    return photoIds;
  });
  if (!photos) return false;
  await deleteFiles(photos);
  return true;
}
