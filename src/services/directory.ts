import { and, asc, eq, exists, ilike, inArray, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  calendarDays, categories, cities, equipment, equipmentKind, memberCategories, profilePhotos, profiles, users,
} from "@/db/schema";
import { translator } from "@/lib/dictionary";
import { MAX_SEARCH_WORDS, searchWords } from "@/lib/validation";

const RESULTS_PER_PAGE = 20;

const hasCategory = (categoryId?: number) =>
  exists(db.select({ one: sql`1` }).from(memberCategories).where(and(
    eq(memberCategories.userId, users.id),
    categoryId ? eq(memberCategories.categoryId, categoryId) : undefined,
  )));

/**
 * Who other members can see: approved accounts that have chosen their work. Admins created from
 * the command line stay out until they fill in their own profile.
 */
export const isListed = () => and(eq(users.status, "approved"), hasCategory());

const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;

/** Lets people search for "drone" or "લેન્સ" as well as for a brand or model. */
function kindsNamed(word: string) {
  const text = word.toLowerCase();
  // As typed, and without an English plural ending: "drones", "lenses".
  const wanted = [text, text.replace(/s$/, ""), text.replace(/es$/, "")].filter((w) => w.length >= 3 && w !== "અથવા");
  return equipmentKind.enumValues.filter((kind) => kind !== "other" && [translator("en"), translator("gu")]
    .some((t) => t(`kind_${kind}`).toLowerCase().split(" ").some((name) => wanted.some((w) => name.startsWith(w)))));
}

export type DirectorySearch = {
  name?: string; categoryId?: number; cityId?: number; day?: string; equipment?: string; page: number;
};

/** With a day: booked members are left out, and those who marked it available come first. */
export async function searchMembers(search: DirectorySearch) {
  const where: (SQL | undefined)[] = [isListed()];
  if (search.name) where.push(ilike(profiles.fullName, like(search.name)));
  if (search.categoryId) where.push(hasCategory(search.categoryId));
  if (search.cityId) where.push(eq(profiles.cityId, search.cityId));
  if (search.equipment) {
    // Every word must match the same item, so "sony a7" does not find a Sony lens and a Canon A7.
    const words = searchWords(search.equipment).slice(0, MAX_SEARCH_WORDS);
    where.push(exists(db.select({ one: sql`1` }).from(equipment).where(and(
      eq(equipment.userId, users.id),
      ...words.map((word) => {
        const kinds = kindsNamed(word);
        return or(
          ilike(sql`${equipment.brand} || ' ' || ${equipment.model}`, like(word)),
          kinds.length ? inArray(equipment.kind, kinds) : undefined,
        );
      }),
    ))));
  }
  if (search.day) where.push(or(isNull(calendarDays.status), ne(calendarDays.status, "booked")));
  const onDay = and(
    eq(calendarDays.userId, users.id),
    search.day ? eq(calendarDays.day, search.day) : sql`false`,
  );

  const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .leftJoin(calendarDays, onDay)
    .where(and(...where));
  const pages = Math.max(1, Math.ceil(total / RESULTS_PER_PAGE));
  const page = Math.min(search.page, pages);
  // Contact details are deliberately not part of the list.
  const rows = await db
    .select({
      id: users.id,
      fullName: profiles.fullName,
      experienceYears: profiles.experienceYears,
      city: cities,
      photoAt: profilePhotos.updatedAt,
      dayStatus: calendarDays.status,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .leftJoin(cities, eq(cities.id, profiles.cityId))
    .leftJoin(profilePhotos, eq(profilePhotos.userId, users.id))
    .leftJoin(calendarDays, onDay)
    .where(and(...where))
    .orderBy(sql`${calendarDays.status} is null`, asc(sql`lower(${profiles.fullName})`), asc(users.id))
    .limit(RESULTS_PER_PAGE)
    .offset((page - 1) * RESULTS_PER_PAGE);
  const work = await getCategories(rows.map((r) => r.id));
  return { rows: rows.map((r) => ({ ...r, categories: work.get(r.id) ?? [] })), total, page, pages };
}

async function getCategories(userIds: string[]) {
  const byUser = new Map<string, { nameEn: string; nameGu: string }[]>();
  if (!userIds.length) return byUser;
  const rows = await db
    .select({ userId: memberCategories.userId, nameEn: categories.nameEn, nameGu: categories.nameGu })
    .from(memberCategories)
    .innerJoin(categories, eq(categories.id, memberCategories.categoryId))
    .where(inArray(memberCategories.userId, userIds))
    .orderBy(asc(categories.id));
  for (const { userId, ...names } of rows) byUser.set(userId, [...(byUser.get(userId) ?? []), names]);
  return byUser;
}

/** What approved members see of each other. Returns null for anyone who is not listed. */
export async function getListedMember(id: string) {
  const [row] = await db
    .select({
      id: users.id,
      mobile: users.mobile,
      fullName: profiles.fullName,
      email: profiles.email,
      instagram: profiles.instagram,
      facebook: profiles.facebook,
      area: profiles.area,
      experienceYears: profiles.experienceYears,
      bio: profiles.bio,
      software: profiles.software,
      city: cities,
      photoAt: profilePhotos.updatedAt,
    })
    .from(users)
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .leftJoin(cities, eq(cities.id, profiles.cityId))
    .leftJoin(profilePhotos, eq(profilePhotos.userId, users.id))
    .where(and(eq(users.id, id), isListed()));
  if (!row) return null;
  return { ...row, categories: (await getCategories([id])).get(id) ?? [] };
}
