import { and, asc, count, eq } from "drizzle-orm";
import { db, inTurn } from "@/db";
import { auditLog, equipment } from "@/db/schema";
import type { MessageKey } from "@/lib/dictionary";
import type { EquipmentInput } from "@/lib/validation";

const MAX_ITEMS = 40;

export type EquipmentItem = Omit<typeof equipment.$inferSelect, "userId">;

export async function getEquipment(userId: string): Promise<EquipmentItem[]> {
  return db.select({ id: equipment.id, kind: equipment.kind, brand: equipment.brand, model: equipment.model })
    .from(equipment).where(eq(equipment.userId, userId))
    .orderBy(asc(equipment.kind), asc(equipment.brand), asc(equipment.model));
}

export async function addEquipment(userId: string, input: EquipmentInput): Promise<MessageKey | null> {
  return inTurn(async (tx) => {
    const [{ total }] = await tx.select({ total: count() }).from(equipment).where(eq(equipment.userId, userId));
    if (total >= MAX_ITEMS) return "err_equipment_full";
    const added = await tx.insert(equipment).values({ userId, ...input })
      .onConflictDoNothing().returning({ id: equipment.id });
    return added.length ? null : "err_equipment_exists";
  });
}

/** Only removes the item when it belongs to `userId`. `actorId` is set when an admin does it. */
export async function removeEquipment(userId: string, id: number, actorId?: string) {
  await db.transaction(async (tx) => {
    const [item] = await tx.delete(equipment)
      .where(and(eq(equipment.id, id), eq(equipment.userId, userId))).returning();
    if (item && actorId) {
      await tx.insert(auditLog).values({ actorId, targetId: userId, action: "equipment_removed" });
    }
  });
}
