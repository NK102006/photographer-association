"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { fail, fieldError, type FormState, zodFail } from "@/lib/form-state";
import { consume } from "@/lib/rate-limit";
import { equipmentSchema, markDaysSchema, rowIdSchema } from "@/lib/validation";
import { markDays } from "@/services/calendar";
import { addEquipment, removeEquipment } from "@/services/equipment";

const withinLimit = (userId: string) => consume([{ key: `work:${userId}`, max: 120, minutes: 15 }]);

export async function addEquipmentAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!(await withinLimit(user.id))) return fail("err_rate");
  const input = equipmentSchema.safeParse({
    kind: form.get("kind"),
    brand: form.get("brand"),
    brandOther: form.get("brandOther") ?? "",
    model: form.get("model"),
  });
  if (!input.success) return zodFail(input.error);
  const error = await addEquipment(user.id, input.data);
  if (error) return error === "err_equipment_exists" ? fieldError("model", error) : fail(error);
  revalidatePath("/equipment");
  return { ok: true, message: "ok_saved" };
}

export async function removeEquipmentAction(form: FormData) {
  const user = await requireUser();
  if (!(await withinLimit(user.id))) redirect("/equipment?limit=1");
  const id = rowIdSchema.safeParse(form.get("id")).data;
  if (id) await removeEquipment(user.id, id);
  revalidatePath("/equipment");
  redirect("/equipment"); // Also clears an earlier ?limit=1.
}

/** Called directly by the calendar, so the arguments are as untrusted as any form. */
export async function markDaysAction(days: unknown, status: unknown): Promise<FormState> {
  const user = await requireUser();
  if (!(await withinLimit(user.id))) return fail("err_rate");
  if (Array.isArray(days) && days.length > 370) return fail("err_days");
  const input = markDaysSchema.safeParse({ days, status });
  if (!input.success) return fail("err_days");
  if (!(await markDays(user.id, input.data.days, input.data.status))) return fail("err_day_confirmed");
  revalidatePath("/calendar");
  return { ok: true, message: "ok_saved" };
}
