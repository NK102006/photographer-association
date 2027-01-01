import { existsSync, readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { gt, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import {
  auditLog, bookings, calendarDays, categories, cities, equipment, memberCategories, portfolio, profiles, rateLimits, requirements, sessions,
  unusedFiles, users,
} from "@/db/schema";
import { today } from "@/lib/calendar";
import { hashPassword } from "@/lib/password";

export { db, pool };

/** The migrations add this many; anything above was added by a test. */
const SEEDED = { categories: 6, cities: 29 };
export const PASSWORD = "Correct-horse-7";
let passwordHash: Promise<string> | undefined;

/** Where vitest.config.ts and playwright.config.ts keep photos. Written out here, so it can never be the real folder. */
export const UPLOADS = path.resolve(".uploads-test");
export const storedFiles = () => (existsSync(UPLOADS) ? readdirSync(UPLOADS).sort() : []);

/** Removes all test data. Refuses to run against anything but the test database. */
export async function resetDb() {
  const { rows } = await pool.query<{ name: string }>("select current_database() as name");
  if (!rows[0].name.endsWith("_test")) throw new Error(`Refusing to clear "${rows[0].name}": not a test database.`);
  await db.delete(auditLog);
  await db.delete(rateLimits);
  await db.delete(users);
  await db.delete(unusedFiles);
  for (const name of storedFiles()) rmSync(path.join(UPLOADS, name));
  await db.delete(categories).where(gt(categories.id, SEEDED.categories));
  await db.delete(cities).where(gt(cities.id, SEEDED.cities));
  await db.update(categories).set({ active: true });
  await db.update(cities).set({ active: true });
  // Tests rely on ids 1..n, so later additions must not depend on earlier runs.
  await db.execute(sql`select setval('categories_id_seq', ${SEEDED.categories}), setval('cities_id_seq', ${SEEDED.cities})`);
}

let next = 0;
export const newMobile = () => `98${String(10_000_000 + next++)}`;

export async function seedUser(options: Partial<typeof users.$inferInsert> & {
  fullName?: string; categoryIds?: number[]; profile?: Partial<typeof profiles.$inferInsert>;
} = {}) {
  const { fullName = "Test Member", categoryIds = [1], profile, ...user } = options;
  const mobile = user.mobile ?? newMobile();
  const [row] = await db.insert(users)
    .values({ status: "approved", passwordHash: await (passwordHash ??= hashPassword(PASSWORD)), ...user, mobile })
    .returning();
  await db.insert(profiles).values({ userId: row.id, fullName, cityId: 1, ...profile });
  if (categoryIds.length) {
    await db.insert(memberCategories).values(categoryIds.map((categoryId) => ({ userId: row.id, categoryId })));
  }
  return row;
}

export async function seedEquipment(userId: string, ...models: string[]) {
  return db.insert(equipment).values(models.map((name) => {
    const [brand, ...model] = name.split(" ");
    return { userId, kind: "camera" as const, brand, model: model.join(" ") };
  })).returning();
}

/** `day` defaults to ten days from now. */
export async function seedPost(posterId: string, post: Partial<typeof requirements.$inferInsert> = {}) {
  const [row] = await db.insert(requirements)
    .values({ posterId, day: dayFromNow(10), categoryId: 1, cityId: 1, peopleNeeded: 1, createdAt: new Date(), ...post }).returning();
  return row;
}

/** Stores a booking directly, with the calendar entry that a confirmed one has. */
export async function seedBooking(
  post: { id: string; day: string }, memberId: string, status: (typeof bookings.$inferInsert)["status"], byPoster = false,
) {
  await db.insert(bookings).values({ requirementId: post.id, memberId, day: post.day, status, byPoster, updatedAt: new Date() });
  if (status === "confirmed") await db.insert(calendarDays).values({ userId: memberId, day: post.day, status: "booked" });
}

export const dayFromNow = (days: number) => new Date(Date.parse(today()) + days * 86_400_000).toISOString().slice(0, 10);

export const snapshot = async () => ({
  users: await db.select().from(users).orderBy(users.id),
  profiles: await db.select().from(profiles).orderBy(profiles.userId),
  categories: await db.select().from(categories).orderBy(categories.id),
  cities: await db.select().from(cities).orderBy(cities.id),
  sessions: await db.select().from(sessions).orderBy(sessions.tokenHash),
  equipment: await db.select().from(equipment).orderBy(equipment.id),
  calendar: await db.select().from(calendarDays).orderBy(calendarDays.userId, calendarDays.day),
  requirements: await db.select().from(requirements).orderBy(requirements.id),
  bookings: await db.select().from(bookings).orderBy(bookings.id),
  portfolio: await db.select().from(portfolio).orderBy(portfolio.id),
  unusedFiles: await db.select().from(unusedFiles).orderBy(unusedFiles.photoId),
  audit: await db.select().from(auditLog).orderBy(auditLog.id),
});
