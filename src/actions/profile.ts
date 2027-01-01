"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { fail, fieldError, type FormState, zodFail } from "@/lib/form-state";
import { MAX_PHOTO_BYTES, processPhoto } from "@/lib/photo";
import { consume } from "@/lib/rate-limit";
import { profileSchema, readProfileForm } from "@/lib/validation";
import { removePhoto, savePhoto, updateProfile } from "@/services/members";

export async function saveProfileAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  if (!(await consume([{ key: `profile:${user.id}`, max: 40, minutes: 15 }]))) return fail("err_rate");
  const input = profileSchema.safeParse(readProfileForm(form));
  if (!input.success) return zodFail(input.error);
  const problem = await updateProfile(user.id, input.data);
  if (problem) return fieldError(problem.field, problem.error);
  revalidatePath("/", "layout");
  return { ok: true, message: "ok_saved" };
}

export async function uploadPhotoAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_PHOTO_BYTES) return fail("err_photo");
  if (!(await consume([{ key: `photo:${user.id}`, max: 20, minutes: 60 }]))) return fail("err_rate");
  const photo = await processPhoto(Buffer.from(await file.arrayBuffer()));
  if (!photo) return fail("err_photo");
  await savePhoto(user.id, photo);
  revalidatePath("/", "layout");
  return { ok: true, message: "photo_saved" };
}

export async function removePhotoAction(): Promise<FormState> {
  const user = await requireUser();
  await removePhoto(user.id);
  revalidatePath("/", "layout");
  return { ok: true, message: "photo_removed" };
}
