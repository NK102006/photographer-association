import { eq } from "drizzle-orm";
import sharp from "sharp";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as adminActions from "@/actions/admin";
import { changePasswordAction, loginAction, logoutAction, registerAction, toggleLanguageAction } from "@/actions/auth";
import { removePhotoAction, saveProfileAction, uploadPhotoAction } from "@/actions/profile";
import { GET as getPhotoRoute } from "@/app/api/photo/[userId]/route";
import { auditLog, equipment, sessions, users } from "@/db/schema";
import { networkOf } from "@/lib/rate-limit";
import { getCurrentUser } from "@/lib/session";
import { deleteMember, getMember, resetPassword, savePhoto, setStatus } from "@/services/members";
import { db, newMobile, PASSWORD, resetDb, seedEquipment, seedUser, snapshot } from "./support/db";
import { form, newBrowser, outcome, request } from "./support/request";

beforeEach(resetDb);
afterEach(() => vi.unstubAllEnvs());
afterAll(resetDb);

const registerForm = (mobile: string, change: Record<string, string | string[]> = {}) => form({
  fullName: "New Member", mobile, cityId: "1", categoryIds: ["1"], password: "Tripod-Lens-42",
  passwordConfirm: "Tripod-Lens-42", consent: "on", ...change,
});
const profileForm = (change: Record<string, string | string[]> = {}) =>
  form({ fullName: "Edited Name", cityId: "1", categoryIds: ["1"], ...change });
const login = (mobile: string, password = PASSWORD) => outcome(loginAction({}, form({ mobile, password })));
const passwordForm = (current: string, next: string) => form({ current, password: next, passwordConfirm: next });

async function signIn(options: Parameters<typeof seedUser>[0] = {}) {
  newBrowser();
  const user = await seedUser(options);
  await login(user.mobile);
  return user;
}

describe("register", () => {
  it("logs the new member in as pending and goes to /home", async () => {
    const mobile = newMobile();
    expect(await outcome(registerAction({}, registerForm(`+91 ${mobile}`)))).toEqual({ redirect: "/home" });
    expect(await getCurrentUser()).toMatchObject({ role: "member", status: "pending", mustChangePassword: false });
    expect((await db.select().from(users))[0].mobile).toBe(mobile);
  });
  it("ignores role and status sent with the form", async () => {
    await outcome(registerAction({}, registerForm(newMobile(), { role: "admin", status: "approved", mustChangePassword: "false" })));
    expect((await db.select().from(users))[0]).toMatchObject({ role: "member", status: "pending" });
  });
  it("creates one account from simultaneous submissions", async () => {
    const mobile = newMobile();
    const results = await Promise.all(Array.from({ length: 5 }, () => outcome(registerAction({}, registerForm(mobile)))));
    expect(results.filter((r) => "redirect" in r)).toHaveLength(1);
    expect(results.filter((r) => "fields" in r && r.fields?.mobile === "err_mobile_taken")).toHaveLength(4);
    expect(await db.select().from(users)).toHaveLength(1);
  });
});

describe("a mobile number belongs to one account", () => {
  const formats = (m: string) => [m, `+91 ${m.slice(0, 5)} ${m.slice(5)}`, `91${m}`, `0${m}`, m.replace(/\d/g, (d) => String.fromCharCode(0x0ae6 + Number(d)))];
  it("cannot be registered again in any format, also not all at once", async () => {
    const mobile = newMobile();
    const results = await Promise.all(formats(mobile).map((m) => outcome(registerAction({}, registerForm(m)))));
    expect(results.filter((r) => "redirect" in r)).toHaveLength(1);
    for (const m of formats(mobile)) expect(await outcome(registerAction({}, registerForm(m)))).toMatchObject({ fields: { mobile: "err_mobile_taken" } });
    expect((await db.select().from(users)).map((u) => u.mobile)).toEqual([mobile]);
  });
  it("cannot be given to another member by an admin in any format", async () => {
    await signIn({ role: "admin" });
    const [taken, target] = [await seedUser(), await seedUser()];
    const before = await snapshot();
    for (const mobile of formats(taken.mobile)) {
      expect(await outcome(adminActions.changeMobileAction({}, form({ memberId: target.id, mobile, called: "on" }))))
        .toMatchObject({ fields: { mobile: "err_mobile_taken" } });
    }
    expect(await snapshot()).toEqual(before);
  });
  it("is required, must have ten digits, and only `mobile` counts", async () => {
    for (const mobile of ["98765432101", "", "123"]) {
      expect(await outcome(registerAction({}, registerForm(mobile, { whatsapp: "9111111111" })))).toMatchObject({ fields: { mobile: "err_mobile" } });
    }
    expect(await db.select().from(users)).toEqual([]);
  });
  it("is not changed by the profile actions, even when sent with the form", async () => {
    const user = await signIn();
    const sent = () => profileForm({ whatsapp: "9111111111", mobile: "9111111111" });
    expect(await outcome(saveProfileAction({}, sent()))).toMatchObject({ ok: true });
    await signIn({ role: "admin" });
    const edit = sent();
    edit.set("memberId", user.id);
    expect(await outcome(adminActions.editMemberAction({}, edit))).toMatchObject({ ok: true });
    expect((await getMember(user.id))!.mobile).toBe(user.mobile);
    expect(JSON.stringify(await snapshot())).not.toContain("9111111111");
  });
});

describe("login and sessions", () => {
  it("answers a wrong number and a wrong password identically", async () => {
    const { mobile } = await seedUser();
    const wrongPassword = await login(mobile, "nope");
    expect(wrongPassword).toMatchObject({ ok: false, message: "err_login" });
    expect(await login("9000000001", "nope")).toEqual(wrongPassword);
    expect(request.cookies.size).toBe(0);
  });
  it("sends members to /home and admins to /admin", async () => {
    expect(await login((await seedUser()).mobile)).toEqual({ redirect: "/home" });
    expect(await login((await seedUser({ role: "admin" })).mobile)).toEqual({ redirect: "/admin" });
  });
  it("stores only a hash, for 14 days, in a protected cookie", async () => {
    await signIn();
    const token = request.cookies.get("session")!;
    const [session] = await db.select().from(sessions);
    expect(session.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(session.tokenHash).not.toBe(token);
    expect((session.expiresAt.getTime() - Date.now()) / 86_400_000).toBeCloseTo(14, 1);
    expect(request.options.get("session")).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
  });
  it("ends at logout, at expiry and at suspension", async () => {
    await signIn();
    const token = request.cookies.get("session")!;
    expect(await outcome(logoutAction())).toEqual({ redirect: "/login" });
    request.cookies.set("session", token);
    expect(await getCurrentUser()).toBeNull();

    const user = await signIn();
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) });
    expect(await getCurrentUser()).toBeNull();
    await login(user.mobile);
    expect(await getCurrentUser()).not.toBeNull();
    await db.update(users).set({ status: "suspended" }).where(eq(users.id, user.id));
    expect(await getCurrentUser()).toBeNull();
  });
  it("rejects a made-up cookie", async () => {
    request.cookies.set("session", "x' or '1'='1");
    expect(await getCurrentUser()).toBeNull();
  });
});

describe("where a login continues", () => {
  const id = "0b8f3f0e-5a55-4c1e-9c55-0123456789ab";
  it.each<[string, string]>([
    [`/requirements/${id}`, `/requirements/${id}`], ["https://evil.example", "/home"], ["//evil.example", "/home"], ["/admin", "/home"],
    [`/requirements/${id}/../../admin`, "/home"], [`/requirements/${id}?x=1`, "/home"], [`//evil.example/requirements/${id}`, "/home"],
    [`/requirements/${id}\n`, "/home"], ["/requirements/new", "/home"], ["", "/home"],
  ])("%j leads to %s", async (next, expected) => {
    const { mobile } = await seedUser();
    expect(await outcome(loginAction({}, form({ mobile, password: PASSWORD, next })))).toEqual({ redirect: expected });
  });
});

describe("one browser holds one login", () => {
  it("ends the replaced session, keeps those of other browsers, and names the account in a cookie that grants nothing", async () => {
    const [member, admin] = [await seedUser(), await seedUser({ role: "admin" })];
    newBrowser();
    await login(member.mobile);
    const elsewhere = request.cookies.get("session")!;
    newBrowser();
    await login(member.mobile);
    const replaced = request.cookies.get("session")!;
    expect(request.cookies.get("account")).toBe(member.id);
    await login(admin.mobile);
    expect(request.cookies.get("account")).toBe(admin.id);
    expect(request.options.get("session")).toMatchObject({ httpOnly: true });
    expect(await getCurrentUser()).toMatchObject({ id: admin.id });
    request.cookies.set("session", replaced);
    expect(await getCurrentUser()).toBeNull();
    request.cookies.set("session", elsewhere);
    expect(await getCurrentUser()).toMatchObject({ id: member.id });
    expect(await outcome(logoutAction())).toEqual({ redirect: "/login" });
    expect(request.cookies.has("account")).toBe(false);
    newBrowser();
    request.cookies.set("account", admin.id);
    expect(await getCurrentUser()).toBeNull();
  });
  it("a failed login keeps the session", async () => {
    const user = await signIn();
    expect(await login((await seedUser()).mobile, "nope")).toMatchObject({ message: "err_login" });
    expect(await getCurrentUser()).toMatchObject({ id: user.id });
  });
});

describe("failed logins per address", () => {
  const from = (address: string | null, mobile: string, password = "nope") => {
    newBrowser();
    vi.stubEnv("VERCEL", "");
    vi.stubEnv("TRUST_PROXY", address ? "true" : "false");
    if (address) request.headers = new Headers({ "x-forwarded-for": address });
    return login(mobile, password);
  };
  const count = (key: string, n: number) => db.execute(`insert into rate_limits values ('${key}', ${n}, now() + interval '1 hour') on conflict (key) do update set count = ${n}`);
  const warnings = async () => (await snapshot()).audit.map((a) => [a.action, a.actorId, a.targetId, a.detail]);
  beforeEach(() => { vi.spyOn(console, "warn").mockImplementation(() => {}); });
  afterEach(() => { vi.restoreAllMocks(); });

  it.each([["10.0.0.1", "10.0.0.1", 200], [null, "shared", 2000]] as const)("from %s: %s is stopped after %i failures, right passwords do not count", async (address, name, max) => {
    const { mobile } = await seedUser();
    await count(`login-failed:ip:${name}`, max - 1);
    for (let i = 0; i < 3; i++) expect(await from(address, mobile, PASSWORD)).toEqual({ redirect: "/home" });
    expect(await from(address, mobile)).toMatchObject({ message: "err_login" });
    expect(await from(address, mobile, PASSWORD)).toMatchObject({ message: "err_rate" });
    if (address) expect(await from("10.0.0.2", mobile, PASSWORD)).toEqual({ redirect: "/home" });
    await db.execute("update rate_limits set reset_at = now() - interval '1 second'");
    expect(await from(address, mobile, PASSWORD)).toEqual({ redirect: "/home" });
  });
  it("lasts a day", async () => {
    await from("10.0.0.1", "9000000001");
    const { rows } = await db.execute("select extract(epoch from reset_at - now()) / 3600 as hours from rate_limits where key = 'login-failed:ip:10.0.0.1'");
    expect(Number(rows[0].hours)).toBeCloseTo(24, 1);
  });
  it("writes one warning at the 20th different number, repeats not counted", async () => {
    const number = (n: number) => String(9000000000 + n);
    for (let n = 1; n <= 19; n++) await from("10.0.0.1", number(n));
    for (let i = 0; i < 3; i++) await from("10.0.0.1", number(1));
    await from("10.0.0.2", number(50));
    expect(await warnings()).toEqual([]);
    await from("10.0.0.1", number(20));
    expect(await warnings()).toEqual([["login_failures", null, null, "10.0.0.1"]]);
    for (let n = 21; n <= 30; n++) await from("10.0.0.1", number(n));
    expect(await warnings()).toHaveLength(1);
  });
  it("without a trusted address the warning comes at the 200th different number", async () => {
    await from(null, "9000000001");
    const { rows } = await db.execute("select key from rate_limits where key like 'login-failed-numbers%'");
    expect(rows).toHaveLength(1);
    const reach = async (nth: number) => {
      await count(String(rows[0].key), nth - 1);
      await from(null, newMobile());
      return (await warnings()).length;
    };
    const first = [];
    for (let nth = 185; nth <= 201; nth++) if (await reach(nth)) { first.push(nth); break; }
    expect(first).toEqual([200]);
  });
});

describe("rate limits", () => {
  it("stops the ninth attempt for one number, even with the right password, and leaves others alone", async () => {
    const [user, other] = [await seedUser(), await seedUser()];
    for (let i = 0; i < 8; i++) expect(await login(user.mobile, "nope")).toMatchObject({ message: "err_login" });
    expect(await login(user.mobile)).toMatchObject({ message: "err_rate" });
    expect(await login(other.mobile)).toEqual({ redirect: "/home" });
    await db.execute("update rate_limits set reset_at = now() - interval '1 second'");
    expect(await login(user.mobile)).toEqual({ redirect: "/home" });
  });
  it("counts simultaneous attempts exactly", async () => {
    const { mobile } = await seedUser();
    const results = await Promise.all(Array.from({ length: 12 }, () => login(mobile, "nope")));
    expect(results.filter((r) => "message" in r && r.message === "err_rate")).toHaveLength(4);
  });
  it("ignores X-Forwarded-For unless a proxy is trusted", async () => {
    vi.stubEnv("TRUST_PROXY", "false");
    vi.stubEnv("VERCEL", "");
    const { mobile } = await seedUser();
    for (let i = 0; i < 8; i++) {
      request.headers = new Headers({ "x-forwarded-for": `10.0.0.${i}` });
      await login(mobile, "nope");
    }
    request.headers = new Headers({ "x-forwarded-for": "10.0.0.99" });
    expect(await login(mobile, "nope")).toMatchObject({ message: "err_rate" });
  });
  it("uses the last address behind a trusted proxy, and one address cannot lock out another", async () => {
    vi.stubEnv("TRUST_PROXY", "true");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { mobile } = await seedUser();
    const from = (address: string, password = "nope") => {
      request.headers = new Headers({ "x-forwarded-for": address });
      return login(mobile, password);
    };
    for (let i = 0; i < 8; i++) expect(await from(`6.6.6.${i}, 10.0.0.1`)).toMatchObject({ message: "err_login" });
    for (let i = 0; i < 32; i++) expect(await from(`7.7.7.${i}, 10.0.0.1`)).toMatchObject({ message: "err_rate" });
    expect(await from("10.0.0.2", PASSWORD)).toEqual({ redirect: "/home" });
    const logged = warn.mock.calls.flat().join(" ");
    expect(logged).toContain(`******${mobile.slice(-4)}`);
    expect(logged).not.toContain(mobile);
    warn.mockRestore();
  });
  it("allows 100 attempts on one number across all addresses", async () => {
    vi.stubEnv("TRUST_PROXY", "true");
    const { mobile } = await seedUser();
    await db.execute(`insert into rate_limits values ('login:mobile:${mobile}', 99, now() + interval '10 minutes')`);
    request.headers = new Headers({ "x-forwarded-for": "10.0.0.1" });
    expect(await login(mobile)).toEqual({ redirect: "/home" });
    request.headers = new Headers({ "x-forwarded-for": "10.0.0.2" });
    expect(await login(mobile)).toMatchObject({ message: "err_rate" });
  });
  it("counts a whole IPv6 /64 network as one address", async () => {
    expect(networkOf("2001:db8:1:2:aaaa::1")).toBe(networkOf("2001:0DB8:1:2:bbbb:c:d:e"));
    expect(networkOf("2001:db8:1:2::1")).not.toBe(networkOf("2001:db8:1:3::1"));
    expect(networkOf("2001:db8::1")).toBe(networkOf("2001:db8:0:0:ffff::"));
    expect(networkOf("::1")).toBe("0:0:0:0::/64");
    expect(networkOf("::ffff:10.0.0.1")).toBe("10.0.0.1");
    expect(networkOf("10.0.0.1")).toBe("10.0.0.1");
    vi.stubEnv("TRUST_PROXY", "true");
    const { mobile } = await seedUser();
    const results = [];
    for (let i = 0; i < 9; i++) {
      request.headers = new Headers({ "x-forwarded-for": `2001:db8:1:2::${i + 1}` });
      results.push(await login(mobile, "nope"));
    }
    expect(results[7]).toMatchObject({ message: "err_login" });
    expect(results[8]).toMatchObject({ message: "err_rate" });
  });
  it("allows 40 profile saves in 15 minutes", async () => {
    const user = await signIn();
    await db.execute(`insert into rate_limits values ('profile:${user.id}', 39, now() + interval '10 minutes')`);
    expect(await outcome(saveProfileAction({}, profileForm()))).toMatchObject({ ok: true });
    expect(await outcome(saveProfileAction({}, profileForm()))).toMatchObject({ message: "err_rate" });
  });
  it("refuses megabytes of input quickly", async () => {
    await signIn();
    const mb = 3 * 1024 * 1024;
    for (const change of [{ softwareOther: ",".repeat(mb) }, { softwareOther: "a,".repeat(mb / 2) }, { bio: "x\n".repeat(mb / 2) },
      { fullName: " x".repeat(mb / 2) }, { instagram: "a.".repeat(mb / 2) }, { email: "a@".repeat(mb / 2) },
      { categoryIds: Array.from({ length: 20_000 }, () => "1") }, { software: Array.from({ length: 20_000 }, (_, i) => `${i}`) }] as Record<string, string | string[]>[]) {
      const start = performance.now();
      expect([Object.keys(change), await outcome(saveProfileAction({}, profileForm(change)))])
        .toEqual([Object.keys(change), expect.objectContaining({ ok: false })]);
      expect([Object.keys(change), performance.now() - start < 1000]).toEqual([Object.keys(change), true]);
    }
  });
  it("allows 30 registrations an hour from one trusted address", { timeout: 60_000 }, async () => {
    vi.stubEnv("TRUST_PROXY", "true");
    const taken = await seedUser();
    const from = (address: string, mobile = taken.mobile) => {
      request.headers = new Headers({ "x-forwarded-for": address });
      return outcome(registerAction({}, registerForm(mobile)));
    };
    for (let i = 0; i < 30; i++) expect(await from("10.0.0.1")).toMatchObject({ fields: { mobile: "err_mobile_taken" } });
    expect(await from("10.0.0.1", newMobile())).toMatchObject({ message: "err_rate" });
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await from("10.0.0.2", newMobile())).toEqual({ redirect: "/home" });
  });
  it("allows 100 logins in 15 minutes from one trusted address, whatever the number", { timeout: 60_000 }, async () => {
    vi.stubEnv("TRUST_PROXY", "true");
    const user = await seedUser();
    request.headers = new Headers({ "x-forwarded-for": "10.0.0.1" });
    for (let i = 0; i < 100; i++) expect(await login(`70000000${String(i).padStart(2, "0")}`, "nope")).toMatchObject({ message: "err_login" });
    expect(await login(user.mobile)).toMatchObject({ message: "err_rate" });
    request.headers = new Headers({ "x-forwarded-for": "10.0.0.2" });
    expect(await login(user.mobile)).toEqual({ redirect: "/home" });
  });
  it("gives ten times the room when no address can be trusted", async () => {
    vi.stubEnv("TRUST_PROXY", "false");
    vi.stubEnv("VERCEL", "");
    const reset = "now() + interval '10 minutes'";
    await db.execute(`insert into rate_limits values ('register:ip:shared', 299, ${reset}), ('login:ip:shared', 999, ${reset})`);
    const user = await seedUser();
    expect(await outcome(registerAction({}, registerForm(newMobile())))).toEqual({ redirect: "/home" });
    expect(await outcome(registerAction({}, registerForm(newMobile())))).toMatchObject({ message: "err_rate" });
    expect(await login(user.mobile)).toEqual({ redirect: "/home" });
    expect(await login(user.mobile)).toMatchObject({ message: "err_rate" });
  });
});

describe("change password", () => {
  it("needs the current password, ends other sessions and keeps this one", async () => {
    const user = await signIn();
    const oldToken = request.cookies.get("session")!;
    expect(await outcome(changePasswordAction({}, passwordForm("wrong", "Tripod-Lens-42"))))
      .toMatchObject({ fields: { current: "err_password_current" } });
    expect(await outcome(changePasswordAction({}, passwordForm(PASSWORD, "Tripod-Lens-42")))).toEqual({ redirect: "/home" });
    expect((await getCurrentUser())!.id).toBe(user.id);
    request.cookies.set("session", oldToken);
    expect(await getCurrentUser()).toBeNull();
  });
  const formats = (m: string) => [m, `+91${m}`, `+91 ${m.slice(0, 5)} ${m.slice(5)}`, `91${m}`, `0${m}`, `${m.slice(0, 5)}-${m.slice(5)}`,
    m.replace(/\d/g, (d) => String.fromCharCode(0x0ae6 + Number(d)))];
  it("may be easy, but keeps the other rules", async () => {
    const user = await signIn();
    let current = PASSWORD;
    for (const next of ["12345678", "password", "11111111", newMobile()]) {
      expect(await outcome(changePasswordAction({}, passwordForm(current, next)))).toEqual({ redirect: "/home" });
      expect(await login(user.mobile, next)).toEqual({ redirect: "/home" });
      current = next;
    }
    const refused: [string, string, object][] = [
      ["1234567", "1234567", { password: "err_password_short" }], ["1".repeat(129), "1".repeat(129), { password: "err_too_long" }],
      ["12345678", "12345679", { passwordConfirm: "err_password_match" }], [current, current, { password: "err_password_same" }],
    ];
    for (const [password, passwordConfirm, fields] of refused) {
      expect(await outcome(changePasswordAction({}, form({ current, password, passwordConfirm })))).toMatchObject({ fields });
    }
    expect(await login(user.mobile, current)).toEqual({ redirect: "/home" });
  });
  it("may not be a member's own number in any format, at registration or later", async () => {
    const mobile = newMobile();
    for (const own of formats(mobile)) {
      expect([own, await outcome(registerAction({}, registerForm(mobile, { password: own, passwordConfirm: own })))])
        .toMatchObject([own, { fields: { password: "err_password_own" } }]);
    }
    expect(await db.select().from(users)).toEqual([]);
    for (const status of ["approved", "pending"] as const) {
      const user = await signIn({ status });
      for (const own of formats(user.mobile)) {
        expect(await outcome(changePasswordAction({}, passwordForm(PASSWORD, own)))).toMatchObject({ fields: { password: "err_password_own" } });
      }
      expect(await login(user.mobile)).toEqual({ redirect: "/home" });
    }
  });
  it("may be anything for an admin, even the own number, within the other rules", async () => {
    const admin = await signIn({ role: "admin" });
    expect(await outcome(changePasswordAction({}, passwordForm(PASSWORD, "1234567")))).toMatchObject({ fields: { password: "err_password_short" } });
    expect(await outcome(changePasswordAction({}, passwordForm(PASSWORD, PASSWORD)))).toMatchObject({ fields: { password: "err_password_same" } });
    expect(await outcome(changePasswordAction({}, passwordForm(PASSWORD, admin.mobile)))).toEqual({ redirect: "/admin" });
    expect(await login(admin.mobile, admin.mobile)).toEqual({ redirect: "/admin" });
  });
  it("is the only thing a temporary password can do", async () => {
    await signIn({ mustChangePassword: true });
    expect(await outcome(saveProfileAction({}, profileForm()))).toEqual({ redirect: "/change-password" });
    expect(await outcome(removePhotoAction())).toEqual({ redirect: "/change-password" });
    await outcome(changePasswordAction({}, passwordForm(PASSWORD, "Tripod-Lens-42")));
    expect(await outcome(saveProfileAction({}, profileForm()))).toMatchObject({ ok: true });
  });
});

describe("temporary passwords", () => {
  it("work for 72 hours, then neither log in nor keep a session", async () => {
    const admin = await seedUser({ role: "admin" });
    const user = await seedUser();
    const password = (await resetPassword(admin.id, user.id))!;
    const expiry = async () => (await db.select().from(users).where(eq(users.id, user.id)))[0].temporaryPasswordExpiresAt;
    expect(((await expiry())!.getTime() - Date.now()) / 3_600_000).toBeCloseTo(72, 1);
    expect(await login(user.mobile, password)).toEqual({ redirect: "/home" });
    expect(await getCurrentUser()).toMatchObject({ mustChangePassword: true });

    await db.update(users).set({ temporaryPasswordExpiresAt: new Date(Date.now() - 1000) }).where(eq(users.id, user.id));
    expect(await getCurrentUser()).toBeNull();
    expect(await outcome(changePasswordAction({}, passwordForm(password, "Tripod-Lens-42")))).toEqual({ redirect: "/login" });
    expect(await login(user.mobile, "wrong")).toMatchObject({ message: "err_login" });
    expect(await login(user.mobile, password)).toMatchObject({ message: "err_temporary_expired" });
    await db.update(users).set({ status: "suspended" }).where(eq(users.id, user.id));
    expect(await login(user.mobile, password)).toMatchObject({ message: "err_suspended" });
  });
  it("stop expiring once the member has chosen a password", async () => {
    const admin = await seedUser({ role: "admin" });
    const user = await seedUser();
    const password = (await resetPassword(admin.id, user.id))!;
    await login(user.mobile, password);
    expect(await outcome(changePasswordAction({}, passwordForm(password, "Tripod-Lens-42")))).toEqual({ redirect: "/home" });
    expect((await db.select().from(users).where(eq(users.id, user.id)))[0])
      .toMatchObject({ temporaryPasswordExpiresAt: null, mustChangePassword: false });
    expect(await getCurrentUser()).toMatchObject({ id: user.id });
  });
});

describe("own profile and photo", () => {
  it.each(["pending", "approved", "rejected"] as const)("a %s member edits only the own profile", async (status) => {
    const other = await seedUser({ fullName: "Untouched" });
    const user = await signIn({ status });
    const sent = profileForm({ memberId: other.id, userId: other.id, id: other.id, role: "admin", status: "approved" });
    expect(await outcome(saveProfileAction({}, sent))).toMatchObject({ ok: true });
    expect((await getMember(other.id))!.profile.fullName).toBe("Untouched");
    expect(await getMember(user.id)).toMatchObject({ role: "member", status, profile: { fullName: "Edited Name" } });
  });
  it("records own changes of name and forgets them on deletion", async () => {
    const user = await signIn({ fullName: "Old Name" });
    const entries = async () => (await db.select().from(auditLog).orderBy(auditLog.id)).map((a) => [a.action, a.actorId, a.targetId, a.detail]);
    await outcome(saveProfileAction({}, profileForm({ fullName: "Old Name" })));
    expect(await entries()).toEqual([]);
    await outcome(saveProfileAction({}, profileForm()));
    expect(await entries()).toEqual([["name_changed", user.id, user.id, "Old Name \u2192 Edited Name"]]);
    const admin = await seedUser({ role: "admin" });
    await deleteMember(admin.id, user.id);
    expect((await entries()).map((e) => [e[0], e[3]])).toEqual([["name_changed", null], ["member_deleted", null]]);
  });
  it("stores a valid photo, refuses a bad one and removes it", async () => {
    const user = await signIn();
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } }).png().toBuffer();
    const upload = (data: Buffer | string) =>
      outcome(uploadPhotoAction({}, form({ photo: new File([data as BlobPart], "a.jpg", { type: "image/jpeg" }) })));
    expect(await upload("<svg/>")).toMatchObject({ message: "err_photo" });
    expect(await upload("")).toMatchObject({ message: "err_photo" });
    expect(await outcome(uploadPhotoAction({}, form({ photo: "text" })))).toMatchObject({ message: "err_photo" });
    expect(await upload(png)).toMatchObject({ ok: true });
    expect((await getMember(user.id))!.photoAt).not.toBeNull();
    expect(await outcome(removePhotoAction())).toMatchObject({ ok: true });
    expect((await getMember(user.id))!.photoAt).toBeNull();
  });
  it("serves a photo to its owner, admins and approved members, and to others only while listed", async () => {
    const owner = await seedUser();
    await savePhoto(owner.id, Buffer.from("photo"));
    const status = async (id = owner.id) =>
      (await getPhotoRoute(new Request("http://x"), { params: Promise.resolve({ userId: id }) })).status;
    expect(await status()).toBe(404);
    await login(owner.mobile);
    expect(await status()).toBe(200);
    expect(await status("not-an-id")).toBe(404);
    for (const viewer of [{ status: "pending" }, { status: "rejected" }, { mustChangePassword: true },
      { role: "admin", mustChangePassword: true }] as const) {
      await signIn(viewer);
      expect([viewer, await status()]).toEqual([viewer, 404]);
    }
    await signIn();
    expect(await status()).toBe(200);
    for (const hidden of ["pending", "rejected", "suspended"] as const) {
      await db.update(users).set({ status: hidden }).where(eq(users.id, owner.id));
      expect([hidden, await status()]).toEqual([hidden, 404]);
    }
    await db.update(users).set({ status: "approved" }).where(eq(users.id, owner.id));
    await db.execute(`delete from member_categories where user_id = '${owner.id}'`);
    expect(await status()).toBe(404);
    await signIn({ role: "admin" });
    expect(await status()).toBe(200);
  });
});

describe("admin actions", () => {
  /** Every exported admin action with input that would succeed for an admin. */
  const calls = (id: string, itemId = 0): Record<keyof typeof adminActions, () => Promise<unknown>> => ({
    setStatusAction: () => adminActions.setStatusAction({}, form({ memberId: id, status: "suspended", reason: "x" })),
    resetPasswordAction: () => adminActions.resetPasswordAction({}, form({ memberId: id })),
    changeMobileAction: () => adminActions.changeMobileAction({}, form({ memberId: id, mobile: "9222222222", called: "on" })),
    editMemberAction: () => adminActions.editMemberAction({}, form({ memberId: id, fullName: "Hacked", cityId: "1", categoryIds: "1" })),
    removeMemberPhotoAction: () => adminActions.removeMemberPhotoAction({}, form({ memberId: id })),
    removeMemberEquipmentAction: () => adminActions.removeMemberEquipmentAction(form({ memberId: id, id: String(itemId) })),
    deleteMemberAction: () => adminActions.deleteMemberAction({}, form({ memberId: id, confirm: "on" })),
    addListItemAction: () => adminActions.addListItemAction({}, form({ list: "cities", nameEn: "Hack", nameGu: "હેક" })),
    toggleListItemAction: () => adminActions.toggleListItemAction(form({ list: "cities", id: "1", active: "false" })),
  });
  const everyCall = async (id: string) => {
    const [item] = await db.select().from(equipment).where(eq(equipment.userId, id));
    const results: Record<string, unknown> = {};
    for (const [name, call] of Object.entries(calls(id, item.id))) results[name] = await outcome(call());
    return results;
  };
  const all = (value: unknown) => Object.fromEntries(Object.keys(adminActions).map((name) => [name, value]));

  it("do nothing for signed-out visitors", async () => {
    const target = await seedUser();
    await savePhoto(target.id, Buffer.from("x"));
    await seedEquipment(target.id, "Sony A7");
    const before = await snapshot();
    expect(await everyCall(target.id)).toEqual(all({ redirect: "/login" }));
    expect(await snapshot()).toEqual(before);
    expect((await getMember(target.id))!.photoAt).not.toBeNull();
  });
  it.each(["pending", "approved", "rejected"] as const)("do nothing for a %s member, on others or on themselves", async (status) => {
    const target = await seedUser();
    const self = await signIn({ status });
    await seedEquipment(target.id, "Sony A7");
    await seedEquipment(self.id, "Sony A7");
    const before = await snapshot();
    expect(await everyCall(target.id)).toEqual(all({ notFound: true }));
    expect(await everyCall(self.id)).toEqual(all({ notFound: true }));
    expect(await snapshot()).toEqual(before);
  });
  it("do nothing for an admin who still has a temporary password", async () => {
    const target = await seedUser();
    await seedEquipment(target.id, "Sony A7");
    await signIn({ role: "admin", mustChangePassword: true });
    const before = await snapshot();
    expect(await everyCall(target.id)).toEqual(all({ redirect: "/change-password" }));
    expect(await snapshot()).toEqual(before);
  });
  it("do not touch admin accounts, their own included", async () => {
    const other = await seedUser({ role: "admin" });
    await savePhoto(other.id, Buffer.from("x"));
    const [item] = await seedEquipment(other.id, "Sony A7");
    const self = await signIn({ role: "admin" });
    const before = await snapshot();
    for (const id of [other.id, self.id, "not-an-id", crypto.randomUUID()]) {
      for (const name of ["setStatusAction", "resetPasswordAction", "changeMobileAction", "editMemberAction",
        "removeMemberPhotoAction", "deleteMemberAction"] as const) {
        expect([name, await outcome(calls(id)[name]())]).toEqual([name, expect.objectContaining({ ok: false })]);
      }
      await calls(id, item.id).removeMemberEquipmentAction();
    }
    expect(await snapshot()).toEqual(before);
    expect((await getMember(other.id))!.photoAt).not.toBeNull();
  });
  it("work for an admin", async () => {
    await signIn({ role: "admin" });
    const target = await seedUser();
    await savePhoto(target.id, Buffer.from("x"));
    const [item] = await seedEquipment(target.id, "Sony A7");
    const { deleteMemberAction, toggleListItemAction, removeMemberEquipmentAction, ...rest } = calls(target.id, item.id);
    for (const [name, call] of Object.entries(rest)) {
      expect([name, await outcome(call())]).toEqual([name, expect.objectContaining({ ok: true })]);
    }
    await toggleListItemAction();
    await removeMemberEquipmentAction();
    expect(await db.select().from(equipment)).toHaveLength(0);
    expect((await getMember(target.id))).toMatchObject({ status: "suspended", mobile: "9222222222", profile: { fullName: "Hacked" } });
    expect(await outcome(deleteMemberAction())).toEqual({ redirect: "/admin" });
    expect((await db.select().from(auditLog)).map((a) => a.action).sort()).toEqual([
      "cities_added", "cities_hidden", "equipment_removed", "member_deleted", "mobile_changed", "password_reset",
      "photo_removed", "profile_edited", "status_suspended",
    ]);
    expect(await getMember(target.id)).toBeNull();
  });
  it("need a reason to reject or suspend, and a tick to delete", async () => {
    await signIn({ role: "admin" });
    const target = await seedUser({ status: "pending" });
    const set = (status: string, reason: string) =>
      outcome(adminActions.setStatusAction({}, form({ memberId: target.id, status, reason })));
    expect(await set("rejected", "  ")).toMatchObject({ fields: { reason: "err_required" } });
    expect(await set("rejected", "x".repeat(301))).toMatchObject({ fields: { reason: "err_too_long" } });
    expect(await set("pending", "x")).toMatchObject({ ok: false });
    expect(await outcome(adminActions.deleteMemberAction({}, form({ memberId: target.id })))).toMatchObject({ fields: { confirm: "err_confirm" } });
    expect((await getMember(target.id))!.status).toBe("pending");
  });
  it("need a confirmed call to change a login number", async () => {
    await signIn({ role: "admin" });
    const target = await seedUser();
    for (const called of [{}, { called: "true" }] as Record<string, string>[]) {
      expect(await outcome(adminActions.changeMobileAction({}, form({ memberId: target.id, mobile: "9222222222", ...called }))))
        .toMatchObject({ fields: { called: "err_confirm" } });
    }
    expect((await getMember(target.id))!.mobile).toBe(target.mobile);
  });
  it.each(["pending", "rejected", "suspended"] as const)("need a confirmed call to approve a %s member", async (status) => {
    await signIn({ role: "admin" });
    const target = await seedUser({ status });
    const approve = (extra: Record<string, string>) =>
      outcome(adminActions.setStatusAction({}, form({ memberId: target.id, status: "approved", ...extra })));
    for (const extra of [{}, { called: "" }, { called: "true" }] as Record<string, string>[]) {
      expect(await approve(extra)).toMatchObject({ fields: { called: "err_called" } });
    }
    expect((await getMember(target.id))!.status).toBe(status);
    expect(await approve({ called: "on" })).toMatchObject({ ok: true });
    expect((await getMember(target.id))!.status).toBe("approved");
  });
  it("two admins approving at once: one succeeds, the other is told it changed", async () => {
    await signIn({ role: "admin" });
    const target = await seedUser({ status: "pending" });
    const approve = () => outcome(adminActions.setStatusAction({}, form({ memberId: target.id, status: "approved", called: "on" })));
    const results = await Promise.all([approve(), approve()]);
    expect(results.map((r) => "message" in r && r.message).sort()).toEqual(["err_status_changed", "ok_status"]);
  });
  it("a suspended member loses the session at once", async () => {
    const member = await signIn();
    const admin = await seedUser({ role: "admin" });
    await setStatus(admin.id, member.id, "suspended", "x");
    expect(await outcome(saveProfileAction({}, profileForm()))).toEqual({ redirect: "/login" });
  });
});

it("switches the language back and forth", async () => {
  await toggleLanguageAction();
  expect(request.cookies.get("lang")).toBe("en");
  await toggleLanguageAction();
  expect(request.cookies.get("lang")).toBe("gu");
});
