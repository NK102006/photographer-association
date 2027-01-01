"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { isActiveAdmin, requireAdmin, requireApproved } from "@/lib/auth";
import type { MessageKey } from "@/lib/dictionary";
import { fail, fieldError, type FormState, zodFail } from "@/lib/form-state";
import { attempt, consume } from "@/lib/rate-limit";
import { idSchema, requirementSchema } from "@/lib/validation";
import { mayViewContact, record } from "@/services/log";
import {
  accept, cancelBooking, closeRequirement, createRequirement, decline, markNotificationsSeen, offer,
  rejectMember, selectMember,
} from "@/services/requirements";

const readId = (form: FormData, name: string) => idSchema.safeParse(form.get(name)).data;

function done(error: MessageKey | null, message: MessageKey = "ok_saved"): FormState {
  // Also on errors, which usually mean that the page is out of date.
  revalidatePath("/", "layout");
  return error ? fail(error) : { ok: true, message };
}

export async function createRequirementAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireApproved();
  const input = requirementSchema.safeParse({
    day: form.get("day"),
    categoryId: form.get("categoryId") ?? "",
    cityId: form.get("cityId") ?? "",
    area: form.get("area") ?? "",
    peopleNeeded: form.get("peopleNeeded"),
    note: form.get("note") ?? "",
  });
  if (!input.success) return zodFail(input.error);
  if (!(await consume([{ key: `post:${user.id}`, max: 20, minutes: 1440 }]))) return fail("err_rate");
  const result = await createRequirement(user.id, input.data);
  if ("error" in result) return fieldError(result.field, result.error);
  revalidatePath("/", "layout");
  redirect(`/requirements/${result.id}`);
}

/** Everything a member does about their own part: offer, withdraw, decline, accept, cancel. */
export async function myBookingAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireApproved();
  const id = readId(form, "requirementId");
  if (!id) return fail("err_req_closed");
  if (!(await consume([{ key: `booking:${user.id}`, max: 100, minutes: 60 }]))) return fail("err_rate");
  switch (form.get("step")) {
    case "offer": return done(await offer(user.id, id));
    case "decline": return done(await decline(user.id, id));
    case "accept": return done(await accept(user.id, id));
    case "cancel": return done(await cancelBooking(user.id, id, user.id));
    default: return fail("err_generic");
  }
}

/** What a poster does about the people on their post. Ownership is checked in the service. */
export async function postBookingAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireApproved();
  const id = readId(form, "requirementId");
  const memberId = readId(form, "memberId");
  if (!id || !memberId || memberId === user.id) return fail("err_req_closed");
  if (!(await consume([{ key: `booking:${user.id}`, max: 100, minutes: 60 }]))) return fail("err_rate");
  switch (form.get("step")) {
    case "select": return done(await selectMember(user.id, id, memberId));
    case "reject": return done(await rejectMember(user.id, id, memberId));
    case "cancel": return done(await cancelBooking(user.id, id, memberId));
    case "invite": {
      // An invitation reveals the member's number on the post, so it also counts as viewing it.
      const result = await attempt([{ key: `invite:${user.id}`, max: 30, minutes: 1440 }]);
      if (result === "first-refusal") await record(user.id, "invite_limit_reached");
      if (result !== "ok" || (!isActiveAdmin(user) && !(await mayViewContact(user.id)))) return fail("err_rate");
      return done(await selectMember(user.id, id, memberId, true), "bk_invited");
    }
    default: return fail("err_generic");
  }
}

export async function cancelRequirementAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireApproved();
  const id = readId(form, "requirementId");
  return id ? done(await closeRequirement(user.id, id, "cancelled")) : fail("err_req_closed");
}

export async function removeRequirementAction(_: FormState, form: FormData): Promise<FormState> {
  const admin = await requireAdmin();
  const id = readId(form, "requirementId");
  return id ? done(await closeRequirement(admin.id, id, "removed")) : fail("err_req_closed");
}

/** `until` is when the page was put together. Never later than now, so nothing unseen is marked. */
export async function markSeenAction(until: unknown) {
  const user = await requireApproved();
  const time = typeof until === "number" && Number.isFinite(until) && until > 0 ? Math.min(until, Date.now()) : null;
  if (time === null) return;
  await markNotificationsSeen(user.id, new Date(time));
  revalidatePath("/", "layout");
}
