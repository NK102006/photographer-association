"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin, requireApproved } from "@/lib/auth";
import { fail, fieldError, type FormState, zodFail } from "@/lib/form-state";
import { MAX_PHOTO_BYTES, processPortfolioPhoto } from "@/lib/photo";
import { consume } from "@/lib/rate-limit";
import { idSchema, videoSchema } from "@/lib/validation";
import { getMember } from "@/services/members";
import { addPhoto, addVideo, cleanUpFiles, hasRoomForPhoto, removeItem } from "@/services/portfolio";

/** One photo per call, because Vercel limits the size of a request. */
export async function addPhotoAction(form: FormData): Promise<FormState> {
  const user = await requireApproved();
  const file = form.get("photo");
  if (!(file instanceof File) || file.size === 0 || file.size > MAX_PHOTO_BYTES) return fail("err_photo");
  if (!(await consume([{ key: `portfolio-photo:${user.id}`, max: 60, minutes: 60 }]))) return fail("err_rate");
  if (!(await hasRoomForPhoto(user.id))) return fail("err_photos_full");
  const photo = await processPortfolioPhoto(Buffer.from(await file.arrayBuffer()));
  if (!photo) return fail("err_photo");
  const error = await addPhoto(user.id, photo);
  // Uploads are infrequent enough to double as the clean-up job.
  await cleanUpFiles();
  revalidatePath("/", "layout");
  return error ? fail(error) : { ok: true, message: "ok_saved" };
}

export async function addVideoAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireApproved();
  if (!(await consume([{ key: `portfolio-video:${user.id}`, max: 60, minutes: 60 }]))) return fail("err_rate");
  const input = videoSchema.safeParse({ title: form.get("title"), link: form.get("link") });
  if (!input.success) return zodFail(input.error);
  const error = await addVideo(user.id, input.data);
  if (error) return error === "err_video_exists" ? fieldError("link", error) : fail(error);
  revalidatePath("/", "layout");
  return { ok: true, message: "ok_saved" };
}

export async function removeItemAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireApproved();
  const id = idSchema.safeParse(form.get("id")).data;
  if (id) await removeItem(user.id, id);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function removeMemberItemAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const memberId = idSchema.safeParse(form.get("memberId")).data;
  const id = idSchema.safeParse(form.get("id")).data;
  if (!memberId || !id || (await getMember(memberId))?.role !== "member") return fail("err_not_found");
  await removeItem(memberId, id, admin.id);
  revalidatePath("/", "layout");
  return { ok: true };
}
