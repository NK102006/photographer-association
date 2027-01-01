import { and, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { db, inTurn, type Tx } from "@/db";
import { bookings, calendarDays } from "@/db/schema";
import { today } from "@/lib/calendar";

export type DayStatus = (typeof calendarDays.$inferSelect)["status"];
export type Calendar = Record<string, DayStatus>;

/** Marked days from today on, keyed by date. */
export async function getCalendar(userId: string): Promise<Calendar> {
  const rows = await db.select({ day: calendarDays.day, status: calendarDays.status }).from(calendarDays)
    .where(and(eq(calendarDays.userId, userId), gte(calendarDays.day, today())));
  return Object.fromEntries(rows.map((r) => [r.day, r.status]));
}

/** After a cancelled booking the day is available again. */
export async function freeDays(tx: Tx, booked: { memberId: string; day: string }[]) {
  for (const { memberId, day } of booked) {
    await tx.update(calendarDays).set({ status: "available" })
      .where(and(eq(calendarDays.userId, memberId), eq(calendarDays.day, day)));
  }
}

/** Returns false, changing nothing, when a day to be opened up has a confirmed booking. */
export async function markDays(userId: string, days: string[], status: DayStatus | "clear") {
  return inTurn(async (tx) => {
    if (status !== "booked") {
      const [confirmed] = await tx.select({ id: bookings.id }).from(bookings).where(and(
        eq(bookings.memberId, userId), eq(bookings.status, "confirmed"), inArray(bookings.day, days),
      )).limit(1);
      if (confirmed) return false;
    }
    // Past days are of no use to anyone, so they are not kept.
    await tx.delete(calendarDays).where(and(eq(calendarDays.userId, userId), lt(calendarDays.day, today())));
    if (status === "clear") {
      await tx.delete(calendarDays).where(and(eq(calendarDays.userId, userId), inArray(calendarDays.day, days)));
    } else {
      await tx.insert(calendarDays).values(days.map((day) => ({ userId, day, status })))
        .onConflictDoUpdate({ target: [calendarDays.userId, calendarDays.day], set: { status: sql`excluded.status` } });
    }
    return true;
  });
}
