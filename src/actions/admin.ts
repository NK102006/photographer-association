"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { fail, fieldError, type FormState, zodFail } from "@/lib/form-state";
import {
  idSchema, listItemSchema, mobileSchema, profileSchema, readProfileForm, reasonSchema, rowIdSchema,
} from "@/lib/validation";
import { removeEquipment } from "@/services/equipment";
import { addListItem, isListName, setListItemActive } from "@/services/lists";
import {
  changeMobile, deleteMember, getMember, type NewStatus, removePhoto, resetPassword, setStatus,
  updateProfile,
} from "@/services/members";

const readId = (form: FormData) => idSchema.safeParse(form.get("memberId")).data;

export async function setStatusAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const id = readId(form);
  const status = form.get("status");
  const reason = reasonSchema.safeParse(form.get("reason") ?? "");
  if (!id || (status !== "approved" && status !== "rejected" && status !== "suspended")) {
    return fail("err_not_found");
  }
  if (!reason.success) return fieldError("reason", "err_too_long");
  // Nobody checks numbers by SMS, so an admin must confirm each one before contact details open up.
  if (status === "approved" && form.get("called") !== "on") return fieldError("called", "err_called");
  if (status !== "approved" && !reason.data) return fieldError("reason", "err_required");
  if (!(await setStatus(admin.id, id, status satisfies NewStatus, reason.data))) {
    return fail("err_status_changed");
  }
  revalidatePath("/admin", "layout");
  return { ok: true, message: "ok_status" };
}

export async function resetPasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const id = readId(form);
  const password = id && (await resetPassword(admin.id, id));
  return password ? { ok: true, message: "admin_temp_pw", temporaryPassword: password } : fail("err_not_found");
}

export async function changeMobileAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const id = readId(form);
  if (!id) return fail("err_not_found");
  // A caller who claims to be a member with a new number could otherwise take over the account.
  if (form.get("called") !== "on") return fieldError("called", "err_confirm");
  const mobile = mobileSchema.safeParse(form.get("mobile"));
  if (!mobile.success) return fieldError("mobile", "err_mobile");
  const error = await changeMobile(admin.id, id, mobile.data);
  if (error) return fieldError("mobile", error);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "ok_saved" };
}

export async function editMemberAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const id = readId(form);
  if (!id || (await getMember(id))?.role !== "member") return fail("err_not_found");
  const input = profileSchema.safeParse(readProfileForm(form));
  if (!input.success) return zodFail(input.error);
  const problem = await updateProfile(id, input.data, admin.id);
  if (problem) return fieldError(problem.field, problem.error);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "ok_saved" };
}

export async function removeMemberPhotoAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const id = readId(form);
  if (!id || (await getMember(id))?.role !== "member") return fail("err_not_found");
  await removePhoto(id, admin.id);
  revalidatePath("/admin", "layout");
  return { ok: true, message: "photo_removed" };
}

export async function removeMemberEquipmentAction(form: FormData) {
  const admin = await requireAdmin();
  const memberId = readId(form);
  const itemId = rowIdSchema.safeParse(form.get("id")).data;
  if (!memberId || !itemId || (await getMember(memberId))?.role !== "member") return;
  await removeEquipment(memberId, itemId, admin.id);
  revalidatePath("/admin", "layout");
}

export async function deleteMemberAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const id = readId(form);
  if (!id) return fail("err_not_found");
  if (form.get("confirm") !== "on") return fieldError("confirm", "err_confirm");
  if (!(await deleteMember(admin.id, id))) return fail("err_not_found");
  revalidatePath("/admin", "layout");
  redirect("/admin");
}

export async function addListItemAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const list = form.get("list");
  if (!isListName(list)) return fail("err_generic");
  const input = listItemSchema.safeParse({ nameEn: form.get("nameEn"), nameGu: form.get("nameGu") });
  if (!input.success) return zodFail(input.error);
  if (!(await addListItem(admin.id, list, input.data))) return fieldError("nameEn", "err_exists");
  revalidatePath("/", "layout");
  return { ok: true, message: "ok_saved" };
}

export async function toggleListItemAction(form: FormData) {
  const admin = await requireAdmin();
  const list = form.get("list");
  const id = Number(form.get("id"));
  if (!isListName(list) || !Number.isInteger(id) || id < 1 || id > 2147483647) return;
  await setListItemActive(admin.id, list, id, form.get("active") === "true");
  revalidatePath("/", "layout");
}
