import { desc, eq } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/db";
import { auditLog, profiles } from "@/db/schema";
import { attempt } from "@/lib/rate-limit";

export const record = (actorId: string | null, action: string, detail?: string) =>
  db.insert(auditLog).values({ actorId, targetId: actorId, action, detail });

/**
 * Counts one look at another member's number and returns false when there were too many. Slows down
 * anyone who tries to copy the whole contact list from one account; the admins see it in the log.
 */
export async function mayViewContact(viewerId: string): Promise<boolean> {
  const result = await attempt([
    { key: `view:hour:${viewerId}`, max: 60, minutes: 60 },
    { key: `view:day:${viewerId}`, max: 150, minutes: 1440 },
  ]);
  if (result === "first-refusal") await record(viewerId, "view_limit_reached");
  return result === "ok";
}

const PER_PAGE = 50;

/** One entry more than a page, to know whether there is a next page. */
export async function listLog(page: number) {
  const target = alias(profiles, "target_profile");
  const rows = await db
    .select({
      id: auditLog.id, action: auditLog.action, detail: auditLog.detail, createdAt: auditLog.createdAt,
      actorId: auditLog.actorId, targetId: auditLog.targetId,
      actorName: profiles.fullName, targetName: target.fullName,
    })
    .from(auditLog)
    .leftJoin(profiles, eq(profiles.userId, auditLog.actorId))
    .leftJoin(target, eq(target.userId, auditLog.targetId))
    .orderBy(desc(auditLog.id)).limit(PER_PAGE + 1).offset((page - 1) * PER_PAGE);
  return { rows: rows.slice(0, PER_PAGE), hasNext: rows.length > PER_PAGE };
}
