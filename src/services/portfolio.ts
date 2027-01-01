import { randomUUID } from "node:crypto";
import { and, count, desc, eq, lte } from "drizzle-orm";
import { db, inTurn, isUniqueViolation, type Tx } from "@/db";
import { auditLog, portfolio, unusedFiles, users } from "@/db/schema";
import type { MessageKey } from "@/lib/dictionary";
import type { PortfolioPhoto } from "@/lib/photo";
import { storage } from "@/lib/storage";
import { isListed } from "./directory";

export const MAX_PHOTOS = 20;
export const MAX_VIDEOS = 10;

export type PhotoSize = "large" | "small";
const fileName = (id: string, size: PhotoSize) => `${id}-${size}.webp`;

/** Newest first. */
export async function getPortfolio(userId: string) {
  const rows = await db.select().from(portfolio).where(eq(portfolio.userId, userId))
    .orderBy(desc(portfolio.createdAt), desc(portfolio.id));
  return {
    photos: rows.filter((r) => r.kind === "photo").map((r) => ({ id: r.id, width: r.width!, height: r.height! })),
    videos: rows.filter((r) => r.kind === "video").map((r) => ({ id: r.id, title: r.title!, link: r.link! })),
  };
}
export type Portfolio = Awaited<ReturnType<typeof getPortfolio>>;

const total = async (tx: Tx | typeof db, userId: string, kind: "photo" | "video") =>
  (await tx.select({ n: count() }).from(portfolio).where(and(eq(portfolio.userId, userId), eq(portfolio.kind, kind))))[0].n;

export const hasRoomForPhoto = async (userId: string) => (await total(db, userId, "photo")) < MAX_PHOTOS;

export async function addPhoto(userId: string, photo: PortfolioPhoto): Promise<MessageKey | null> {
  const id = randomUUID();
  // Unless the photo is complete within the hour, its files are cleaned up.
  await db.insert(unusedFiles).values({ photoId: id, dueAt: new Date(Date.now() + 3_600_000) });
  await storage().put(fileName(id, "large"), photo.large);
  await storage().put(fileName(id, "small"), photo.small);
  const added = await inTurn(async (tx) => {
    if ((await total(tx, userId, "photo")) >= MAX_PHOTOS) return false;
    await tx.insert(portfolio).values({ id, userId, kind: "photo", width: photo.width, height: photo.height });
    await tx.delete(unusedFiles).where(eq(unusedFiles.photoId, id));
    return true;
  });
  if (!added) await deleteFiles([id]);
  return added ? null : "err_photos_full";
}

export async function addVideo(userId: string, video: { title: string; link: string }): Promise<MessageKey | null> {
  try {
    return await inTurn(async (tx) => {
      if ((await total(tx, userId, "video")) >= MAX_VIDEOS) return "err_videos_full";
      await tx.insert(portfolio).values({ userId, kind: "video", ...video });
      return null;
    });
  } catch (error) {
    if (isUniqueViolation(error)) return "err_video_exists";
    throw error;
  }
}

/** `actorId` is set when an admin removes something of somebody else. */
export async function removeItem(userId: string, id: string, actorId?: string) {
  const removed = await inTurn(async (tx) => {
    const [row] = await tx.delete(portfolio).where(and(eq(portfolio.id, id), eq(portfolio.userId, userId)))
      .returning({ kind: portfolio.kind });
    if (!row) return null;
    if (row.kind === "photo") await markUnused(tx, [id]);
    if (actorId) await tx.insert(auditLog).values({ actorId, targetId: userId, action: `portfolio_${row.kind}_removed` });
    return row;
  });
  if (removed?.kind === "photo") await deleteFiles([id]);
}

/** Null when the photo does not exist or, for anyone but its owner and admins, is not listed. */
export async function getPhotoFile(id: string, size: PhotoSize, viewer: { id: string; isAdmin: boolean }) {
  const [row] = await db.select({ userId: portfolio.userId, listed: isListed()!.mapWith(Boolean) }).from(portfolio)
    .innerJoin(users, eq(users.id, portfolio.userId))
    .where(and(eq(portfolio.id, id), eq(portfolio.kind, "photo")));
  if (!row || (row.userId !== viewer.id && !viewer.isAdmin && !row.listed)) return null;
  return () => storage().get(fileName(id, size));
}

export const markUnused = async (tx: Tx, photoIds: string[]) => {
  if (!photoIds.length) return;
  // A photo can already be listed when it is removed at the same moment as its owner.
  await tx.insert(unusedFiles).values(photoIds.map((photoId) => ({ photoId, dueAt: new Date() }))).onConflictDoNothing();
};

/** Call after the change is stored. A failure is not the visitor's problem: cleanUpFiles() tries again. */
export async function deleteFiles(photoIds: string[]) {
  for (const id of photoIds) {
    try {
      await storage().remove(fileName(id, "large"));
      await storage().remove(fileName(id, "small"));
      await db.delete(unusedFiles).where(eq(unusedFiles.photoId, id));
    } catch (error) {
      console.error(`Could not delete the files of photo ${id}, will try again:`, error);
      // To the back of the line, so files that keep failing do not hold up the others.
      await db.update(unusedFiles).set({ dueAt: new Date() }).where(eq(unusedFiles.photoId, id))
        .catch((e) => console.error("Could not postpone it:", e));
    }
  }
}

/** Deletes files left behind by an interrupted upload or an earlier failure. */
export async function cleanUpFiles() {
  const due = await db.select({ id: unusedFiles.photoId }).from(unusedFiles)
    .where(lte(unusedFiles.dueAt, new Date())).orderBy(unusedFiles.dueAt).limit(10);
  await deleteFiles(due.map((f) => f.id));
}
