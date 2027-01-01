import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { auditLog, cities, memberCategories, profilePhotos, profiles, sessions, users } from "@/db/schema";
import type { ProfileInput } from "@/lib/validation";
import { addListItem, getChoices, getList, setListItemActive } from "@/services/lists";
import {
  changeMobile, changePassword, checkLogin, countByStatus, deleteMember, getMember, getPhoto, listMembers,
  registerMember, resetPassword, savePhoto, setStatus, updateProfile,
} from "@/services/members";
import { db, newMobile, PASSWORD, resetDb, seedUser, snapshot } from "./support/db";

let actorId: string;
beforeEach(resetDb);
afterAll(resetDb);

const registration = (mobile = newMobile()) => ({
  fullName: "New Member", mobile, email: null, cityId: 1, categoryIds: [1, 2],
  password: PASSWORD, passwordConfirm: PASSWORD, consent: "on" as const,
});
const edit: ProfileInput = {
  fullName: "Edited", email: null, cityId: 1, categoryIds: [1], instagram: null, facebook: null,
  area: null, experienceYears: 3, bio: null, software: ["Lightroom"],
};
const addSession = (userId: string, tokenHash: string) =>
  db.insert(sessions).values({ userId, tokenHash, expiresAt: new Date(Date.now() + 60_000) });

describe("registration", () => {
  it("stores a pending member and hashes the password", async () => {
    const input = registration();
    const result = await registerMember(input);
    const member = await getMember("userId" in result ? result.userId : "");
    expect(member).toMatchObject({ role: "member", status: "pending", mobile: input.mobile, categoryIds: [1, 2] });
    const [user] = await db.select().from(users);
    expect(user.passwordHash).toMatch(/^\$argon2id\$/);
    expect(user.consentAt).toBeInstanceOf(Date);
    expect(JSON.stringify(member)).not.toContain("argon2");
  });
  it("creates one complete account when the same form arrives ten times at once", async () => {
    const input = registration();
    const results = await Promise.all(Array.from({ length: 10 }, () => registerMember(input)));
    expect(results.filter((r) => "userId" in r)).toHaveLength(1);
    expect(results.filter((r) => "error" in r && r.error === "err_mobile_taken")).toHaveLength(9);
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await db.select().from(profiles)).toHaveLength(1);
    expect(await db.select().from(memberCategories)).toHaveLength(2);
  });
  it("refuses unknown and hidden cities and categories", async () => {
    actorId = (await seedUser({ role: "admin" })).id;
    await setListItemActive(actorId, "cities", 2, false);
    await setListItemActive(actorId, "categories", 3, false);
    expect(await registerMember({ ...registration(), cityId: 2 })).toEqual({ field: "cityId", error: "err_city" });
    expect(await registerMember({ ...registration(), cityId: 9999 })).toEqual({ field: "cityId", error: "err_city" });
    expect(await registerMember({ ...registration(), categoryIds: [1, 3] })).toEqual({ field: "categoryIds", error: "err_category" });
    expect((await db.select().from(users)).map((u) => u.id)).toEqual([actorId]);
  });
});

describe("login and passwords", () => {
  it("tells a suspended member so only after the right password", async () => {
    const { mobile } = await seedUser({ status: "suspended" });
    expect(await checkLogin(mobile, "wrong")).toEqual({ error: "err_login" });
    expect(await checkLogin("9000000000", "wrong")).toEqual({ error: "err_login" });
    expect(await checkLogin(mobile, PASSWORD)).toEqual({ error: "err_suspended" });
  });
  it.each(["pending", "approved", "rejected"] as const)("lets a %s member in", async (status) => {
    const user = await seedUser({ status });
    expect(await checkLogin(user.mobile, PASSWORD)).toEqual({ user: { id: user.id, role: "member" } });
  });
  it("changes the password only with the current one, and ends only that member's sessions", async () => {
    const [user, other] = [await seedUser(), await seedUser()];
    await addSession(user.id, "a");
    await addSession(other.id, "b");
    expect(await changePassword(user.id, "wrong", "Tripod-Lens-42")).toBe(false);
    expect(await db.select().from(sessions)).toHaveLength(2);
    expect(await changePassword(user.id, PASSWORD, "Tripod-Lens-42")).toBe(true);
    expect((await db.select().from(sessions)).map((s) => s.userId)).toEqual([other.id]);
    expect(await checkLogin(user.mobile, PASSWORD)).toEqual({ error: "err_login" });
    expect(await checkLogin(user.mobile, "Tripod-Lens-42")).toHaveProperty("user");
  });
});

describe("profile", () => {
  it("saves every field and replaces the categories", async () => {
    const user = await seedUser({ categoryIds: [1, 2] });
    expect(await updateProfile(user.id, { ...edit, categoryIds: [3, 4], cityId: 5, bio: "નમસ્તે 📷" })).toBeNull();
    const member = await getMember(user.id);
    expect(member!.categoryIds.sort()).toEqual([3, 4]);
    expect(member!.profile).toMatchObject({ fullName: "Edited", cityId: 5, experienceYears: 3, bio: "નમસ્તે 📷" });
  });
  it("keeps hidden items already in use, but does not let others choose them", async () => {
    actorId = (await seedUser({ role: "admin" })).id;
    const [has, hasNot] = [await seedUser({ categoryIds: [2], profile: { cityId: 2 } }), await seedUser()];
    await setListItemActive(actorId, "cities", 2, false);
    await setListItemActive(actorId, "categories", 2, false);
    expect(await updateProfile(has.id, { ...edit, cityId: 2, categoryIds: [2] })).toBeNull();
    expect(await updateProfile(hasNot.id, { ...edit, cityId: 2 })).toEqual({ field: "cityId", error: "err_city" });
    expect(await updateProfile(hasNot.id, { ...edit, categoryIds: [1, 2] })).toEqual({ field: "categoryIds", error: "err_category" });
  });
  it("does not mix the categories of simultaneous saves", async () => {
    const user = await seedUser();
    const sets = [[1, 2], [3, 4], [5, 6]];
    await Promise.all([...sets, ...sets].map((categoryIds) => updateProfile(user.id, { ...edit, categoryIds })));
    expect(sets).toContainEqual((await getMember(user.id))!.categoryIds.sort());
  });
});

describe("member list", () => {
  it("filters, counts and pages without showing admins", async () => {
    await seedUser({ role: "admin", fullName: "Boss" });
    for (let i = 0; i < 21; i++) await seedUser({ fullName: `Person ${i}`, status: i < 2 ? "pending" : "approved" });
    const first = await listMembers({ page: 1 });
    expect(first).toMatchObject({ total: 21, pages: 2, page: 1 });
    expect(first.rows).toHaveLength(20);
    const last = await listMembers({ page: 999 });
    expect(last).toMatchObject({ page: 2 });
    expect(new Set([...first.rows, ...last.rows].map((r) => r.id)).size).toBe(21);
    expect((await listMembers({ page: 1, status: "pending" })).total).toBe(2);
    expect(await countByStatus()).toEqual({ pending: 2, approved: 19, rejected: 0, suspended: 0 });
    expect((await listMembers({ page: 1, query: "Boss" })).total).toBe(0);
  });
  it("searches names and numbers, and treats wildcards as text", async () => {
    await seedUser({ fullName: "આશા પટેલ", mobile: "9123456789" });
    await seedUser({ fullName: "100% Studio_One" });
    const names = async (query: string) => (await listMembers({ page: 1, query })).rows.map((r) => r.fullName);
    expect(await names("આશા")).toEqual(["આશા પટેલ"]);
    expect(await names("studio")).toEqual(["100% Studio_One"]);
    expect(await names("+91 91234 56789")).toEqual(["આશા પટેલ"]);
    expect(await names("2345678")).toEqual(["આશા પટેલ"]);
    expect(await names("%")).toEqual(["100% Studio_One"]);
    expect(await names("_")).toEqual(["100% Studio_One"]);
    expect(await names("\\")).toEqual([]);
    expect(await names("' or 1=1 --")).toEqual([]);
  });
});

describe("admin operations", () => {
  const actor = () => seedUser({ role: "admin" });

  it("allows only the documented status changes", async () => {
    const admin = await actor();
    const allowed = ["pending>approved", "rejected>approved", "suspended>approved", "pending>rejected", "approved>suspended"];
    for (const from of ["pending", "approved", "rejected", "suspended"] as const) {
      for (const to of ["approved", "rejected", "suspended"] as const) {
        const user = await seedUser({ status: from });
        const expected = allowed.includes(`${from}>${to}`);
        expect([from, to, await setStatus(admin.id, user.id, to, "why")]).toEqual([from, to, expected]);
        expect((await getMember(user.id))!.status).toBe(expected ? to : from);
      }
    }
  });
  it("applies simultaneous approvals once, and approve against reject has one winner", async () => {
    const admin = await actor();
    const user = await seedUser({ status: "pending" });
    const results = await Promise.all(Array.from({ length: 8 }, () => setStatus(admin.id, user.id, "approved", null)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await db.select().from(auditLog).where(eq(auditLog.targetId, user.id))).toHaveLength(1);
    const second = await seedUser({ status: "approved" });
    const suspends = await Promise.all([1, 2].map((n) => setStatus(admin.id, second.id, "suspended", `r${n}`)));
    expect(suspends.filter(Boolean)).toHaveLength(1);
  });
  it("suspends: ends sessions and stores the reason; approving clears the reason", async () => {
    const admin = await actor();
    const user = await seedUser();
    await addSession(user.id, "a");
    await setStatus(admin.id, user.id, "suspended", "Unpaid");
    expect(await db.select().from(sessions)).toHaveLength(0);
    expect((await getMember(user.id))!.statusReason).toBe("Unpaid");
    await setStatus(admin.id, user.id, "approved", null);
    expect((await getMember(user.id))!.statusReason).toBeNull();
  });
  it("creates a temporary password that replaces the old one and ends sessions", async () => {
    const admin = await actor();
    const user = await seedUser();
    await addSession(user.id, "a");
    const password = await resetPassword(admin.id, user.id);
    expect(password).toMatch(/^[a-z2-9]{12}$/);
    expect(await db.select().from(sessions)).toHaveLength(0);
    expect(await checkLogin(user.mobile, PASSWORD)).toEqual({ error: "err_login" });
    expect(await checkLogin(user.mobile, password!)).toHaveProperty("user");
    expect((await db.select().from(users).where(eq(users.id, user.id)))[0].mustChangePassword).toBe(true);
  });
  it("changes the number, ends sessions and refuses a taken number", async () => {
    const admin = await actor();
    const [user, other] = [await seedUser(), await seedUser()];
    await addSession(user.id, "a");
    expect(await changeMobile(admin.id, user.id, other.mobile)).toBe("err_mobile_taken");
    expect(await db.select().from(sessions)).toHaveLength(1);
    expect(await changeMobile(admin.id, user.id, "9222222222")).toBeNull();
    expect((await getMember(user.id))!.mobile).toBe("9222222222");
    expect(await db.select().from(sessions)).toHaveLength(0);
  });
  it("deletes the account with its profile and photo, keeping the audit entry", async () => {
    const admin = await actor();
    const user = await seedUser();
    await savePhoto(user.id, Buffer.from("x"));
    expect(await deleteMember(admin.id, user.id)).toBe(true);
    expect(await deleteMember(admin.id, user.id)).toBe(false);
    expect(await getMember(user.id)).toBeNull();
    expect(await getPhoto(user.id)).toBeNull();
    expect(await db.select().from(profilePhotos)).toHaveLength(0);
    expect(await db.select().from(auditLog)).toMatchObject([{ targetId: user.id, action: "member_deleted" }]);
  });
  it("never changes another admin", async () => {
    const [admin, other] = [await actor(), await actor()];
    const before = await snapshot();
    expect(await setStatus(admin.id, other.id, "suspended", "x")).toBe(false);
    expect(await resetPassword(admin.id, other.id)).toBeNull();
    expect(await changeMobile(admin.id, other.id, "9222222222")).toBe("err_not_found");
    expect(await deleteMember(admin.id, other.id)).toBe(false);
    expect(await snapshot()).toEqual(before);
  });
});

describe("categories and cities", () => {
  it("adds, refuses duplicates in any case, hides and shows", async () => {
    actorId = (await seedUser({ role: "admin" })).id;
    expect(await addListItem(actorId, "cities", { nameEn: "Dwarka", nameGu: "દ્વારકા" })).toBe(true);
    expect(await addListItem(actorId, "cities", { nameEn: "dwarka", nameGu: "બીજું" })).toBe(false);
    expect(await addListItem(actorId, "cities", { nameEn: "Other", nameGu: "દ્વારકા" })).toBe(false);
    const [added] = await db.select().from(cities).where(eq(cities.nameEn, "Dwarka"));
    await setListItemActive(actorId, "cities", added.id, false);
    const ids = async (keep?: number[]) => (await getChoices("cities", keep)).map((c) => c.id);
    expect(await ids()).not.toContain(added.id);
    expect(await ids([added.id])).toContain(added.id);
    await setListItemActive(actorId, "cities", added.id, true);
    expect(await ids()).toContain(added.id);
    expect(await getList("categories")).toHaveLength(6);
    expect((await db.select().from(auditLog).orderBy(auditLog.id)).map((a) => [a.actorId, a.action, a.detail])).toEqual([
      [actorId, "cities_added", "Dwarka"], [actorId, "cities_hidden", "Dwarka"], [actorId, "cities_shown", "Dwarka"],
    ]);
  });
  it("adds a name once when it is submitted several times at once", async () => {
    actorId = (await seedUser({ role: "admin" })).id;
    const results = await Promise.all(Array.from({ length: 5 }, () => addListItem(actorId, "categories", { nameEn: "Hybrid", nameGu: "હાઇબ્રિડ" })));
    expect(results.filter(Boolean)).toHaveLength(1);
  });
});
