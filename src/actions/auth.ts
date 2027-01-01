"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { homeFor, requireUser } from "@/lib/auth";
import { fail, fieldError, type FormState, zodFail } from "@/lib/form-state";
import { getLang, LANG_COOKIE } from "@/lib/i18n";
import { attempt, clientIp, consume, ipLimit, isUsedUp, type Limit } from "@/lib/rate-limit";
import { createSession, destroySession } from "@/lib/session";
import {
  changePasswordSchema, loginSchema, normalizeMobile, readProfileForm, registerSchema, safeNext,
} from "@/lib/validation";
import { changePassword, checkLogin, registerMember } from "@/services/members";
import { record } from "@/services/log";

export async function registerAction(_: FormState, form: FormData): Promise<FormState> {
  const input = registerSchema.safeParse({
    ...readProfileForm(form),
    mobile: form.get("mobile"),
    password: form.get("password"),
    passwordConfirm: form.get("passwordConfirm"),
    consent: form.get("consent"),
  });
  if (!input.success) return zodFail(input.error);
  // Generous, because many members can share one mobile-network or office address.
  if (!(await consume([ipLimit("register", await clientIp(), 30, 60)]))) return fail("err_rate");
  const result = await registerMember(input.data);
  if ("error" in result) return fieldError(result.field, result.error);
  await createSession(result.userId);
  redirect("/home");
}

export async function loginAction(_: FormState, form: FormData): Promise<FormState> {
  const input = loginSchema.safeParse({ mobile: form.get("mobile"), password: form.get("password") });
  if (!input.success) return zodFail(input.error);
  const { mobile, password } = input.data;
  const ip = await clientIp();
  // Only failures count here, because many members can share one mobile-network address.
  const failures = ipLimit("login-failed", ip, 200, 1440);
  const allowed = !(await isUsedUp(failures)) && await consume([
    ipLimit("login", ip, 100, 15),
    { key: `login:mobile-ip:${mobile}:${ip ?? "shared"}`, max: 8, minutes: 15 },
    { key: `login:mobile:${mobile}`, max: 100, minutes: 15 },
  ]);
  if (!allowed) {
    console.warn(`Login limit reached for ******${mobile.slice(-4)} from ${ip ?? "unknown address"}`);
    return fail("err_rate");
  }
  const result = await checkLogin(mobile, password);
  if (result.error) {
    if (result.error === "err_login") await countFailedLogin(failures, ip, mobile);
    return fail(result.error);
  }
  await createSession(result.user.id);
  redirect(safeNext(form.get("next")) ?? homeFor(result.user));
}

/** Tells the admins once a day when one address fails on many different numbers. */
async function countFailedLogin(failures: Limit, ip: string | null, mobile: string) {
  await consume([failures]);
  const isNewNumber = await consume([{ key: `login-failed:${ip ?? "shared"}:${mobile}`, max: 1, minutes: 1440 }]);
  const numbers = ipLimit("login-failed-numbers", ip, 20, 1440);
  if (isNewNumber && (await attempt([{ ...numbers, max: numbers.max - 1 }])) === "first-refusal") {
    await record(null, "login_failures", ip ?? undefined);
  }
}

export async function logoutAction() {
  await destroySession();
  redirect("/login");
}

export async function changePasswordAction(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser({ allowTemporaryPassword: true });
  const input = changePasswordSchema.safeParse({
    current: form.get("current"),
    password: form.get("password"),
    passwordConfirm: form.get("passwordConfirm"),
  });
  if (!input.success) return zodFail(input.error);
  // Admins may choose any password: the association decided against a rule for them.
  if (user.role !== "admin" && normalizeMobile(input.data.password) === user.mobile) {
    return fieldError("password", "err_password_own");
  }
  if (!(await consume([{ key: `password:${user.id}`, max: 10, minutes: 15 }]))) return fail("err_rate");
  if (!(await changePassword(user.id, input.data.current, input.data.password))) {
    return fieldError("current", "err_password_current");
  }
  await createSession(user.id);
  redirect(homeFor(user));
}

export async function toggleLanguageAction() {
  const next = (await getLang()) === "en" ? "gu" : "en";
  (await cookies()).set(LANG_COOKIE, next, { path: "/", maxAge: 31_536_000, sameSite: "lax", httpOnly: true });
}
