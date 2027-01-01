import { asc, eq, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { auditLog, categories, cities } from "@/db/schema";

const tables = { categories, cities };
export type ListName = keyof typeof tables;
export type ListItem = { id: number; nameEn: string; nameGu: string; active: boolean };

export const isListName = (value: unknown): value is ListName =>
  value === "categories" || value === "cities";

export async function getList(list: ListName): Promise<ListItem[]> {
  const table = tables[list];
  return db.select().from(table).orderBy(list === "cities" ? asc(table.nameEn) : asc(table.id));
}

/** Active items, plus any hidden ones this profile already uses. */
export async function getChoices(list: ListName, keep: number[] = []) {
  return (await getList(list)).filter((item) => item.active || keep.includes(item.id));
}

/** Returns false when the name is already in the list, ignoring upper and lower case. */
export async function addListItem(actorId: string, list: ListName, item: { nameEn: string; nameGu: string }) {
  const table = tables[list];
  const [existing] = await db.select({ id: table.id }).from(table)
    .where(or(eq(sql`lower(${table.nameEn})`, item.nameEn.toLowerCase()), eq(table.nameGu, item.nameGu)));
  if (existing) return false;
  return db.transaction(async (tx) => {
    const added = await tx.insert(table).values(item).onConflictDoNothing().returning({ id: table.id });
    if (!added.length) return false;
    await tx.insert(auditLog).values({ actorId, action: `${list}_added`, detail: item.nameEn });
    return true;
  });
}

export async function setListItemActive(actorId: string, list: ListName, id: number, active: boolean) {
  const table = tables[list];
  await db.transaction(async (tx) => {
    const [item] = await tx.update(table).set({ active }).where(eq(table.id, id)).returning({ name: table.nameEn });
    if (!item) return;
    await tx.insert(auditLog).values({ actorId, action: `${list}_${active ? "shown" : "hidden"}`, detail: item.name });
  });
}
