import { profilePhotos } from "../src/db/schema";
import { db, expect, seedEquipment, seedUser, signInAs, snapshot, test } from "./fixtures";
import { callAction, result } from "./direct-call";

const attacks = (id: string, itemId: number): [string, Record<string, string>][] => [
  ["setStatusAction", { memberId: id, status: "suspended", reason: "x" }],
  ["resetPasswordAction", { memberId: id }],
  ["changeMobileAction", { memberId: id, mobile: "9222222222", called: "on" }],
  ["editMemberAction", { memberId: id, fullName: "Hacked", cityId: "1", categoryIds: "1" }],
  ["removeMemberPhotoAction", { memberId: id }],
  ["removeMemberEquipmentAction", { memberId: id, id: String(itemId) }],
  ["addListItemAction", { list: "cities", nameEn: "Hack", nameGu: "હેક" }],
  ["toggleListItemAction", { list: "cities", id: "1", active: "false" }],
  ["deleteMemberAction", { memberId: id, confirm: "on" }],
];

test("direct calls to admin actions do nothing for visitors and members", async ({ context, baseURL }) => {
  const target = await seedUser();
  await db.insert(profilePhotos).values({ userId: target.id, data: Buffer.from("x") });
  const [item] = await seedEquipment(target.id, "Sony A7");
  for (const who of ["visitor", "member"]) {
    if (who === "member") await signInAs(context);
    const before = await snapshot();
    for (const [name, fields] of attacks(target.id, item.id)) {
      const response = await callAction(context.request, name, fields, baseURL!);
      expect([who, name, result(response)]).toEqual([who, name, who === "visitor" ? "/login" : 404]);
      expect(await response.text()).not.toContain("temporaryPassword");
    }
    expect(await snapshot()).toEqual(before);
    expect(await db.select().from(profilePhotos)).toHaveLength(1);
  }
});

test("the same direct calls work for an admin, so the test above proves something", async ({ context, baseURL }) => {
  const target = await seedUser();
  const [item] = await seedEquipment(target.id, "Sony A7");
  await signInAs(context, { role: "admin" });
  for (const [name, fields] of attacks(target.id, item.id)) {
    const before = await snapshot();
    const response = await callAction(context.request, name, fields, baseURL!);
    expect([name, result(response)]).toEqual([name, name === "deleteMemberAction" ? "/admin" : 200]);
    if (name !== "removeMemberPhotoAction") expect([name, await snapshot()]).not.toEqual([name, before]);
  }
});

test("direct calls to equipment actions cannot reach another member's items", async ({ context, baseURL }) => {
  const other = await seedUser();
  const [item] = await seedEquipment(other.id, "Sony A7");
  const remove = async (id: number) => result(await callAction(context.request, "removeEquipmentAction", { id: String(id) }, baseURL!, "/equipment"));
  const before = await snapshot();
  expect(await remove(item.id)).toBe("/login");
  expect(await snapshot()).toEqual(before);
  const user = await signInAs(context);
  const [own] = await seedEquipment(user.id, "Canon R5");
  await remove(item.id);
  expect((await snapshot()).equipment.map((e) => e.id)).toEqual([item.id, own.id]);
  await remove(own.id);
  expect((await snapshot()).equipment.map((e) => e.id)).toEqual([item.id]);
});

test("a server action call from another site is refused", async ({ context }) => {
  const target = await seedUser();
  await signInAs(context, { role: "admin" });
  const before = await snapshot();
  const response = await callAction(context.request, "deleteMemberAction", { memberId: target.id, confirm: "on" }, "https://evil.example");
  expect(response.status()).toBeGreaterThanOrEqual(400);
  expect(await snapshot()).toEqual(before);
});

test("signed-out visitors are sent to the login page", async ({ page }) => {
  const target = await seedUser();
  for (const path of ["/home", "/profile", "/change-password", "/equipment", "/calendar", "/members", `/members/${target.id}`,
    "/requirements", "/requirements/new", "/requirements/posts", "/requirements/jobs", "/notifications", "/admin/log", "/admin", "/admin/lists", `/admin/members/${target.id}`]) {
    await page.goto(path);
    await expect(page).toHaveURL("/login");
  }
});

for (const status of ["pending", "approved", "rejected"] as const) {
  test(`a ${status} member gets "not found" on admin pages`, async ({ page, context }) => {
    const target = await seedUser({ fullName: "Private Person" });
    await signInAs(context, { status });
    for (const path of ["/admin", "/admin/lists", "/admin/log", `/admin/members/${target.id}`]) {
      const response = await page.goto(path);
      expect(response!.status()).toBe(404);
      await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
      expect(await response!.text()).not.toContain("Private Person");
    }
    await page.goto("/home");
    await expect(page.getByRole("link", { name: "Members", exact: true })).toHaveCount(0);
  });
}

test("photos are only for the owner, approved members and admins", async ({ context }) => {
  const owner = await seedUser();
  await db.insert(profilePhotos).values({ userId: owner.id, data: Buffer.from("x") });
  const status = async () => (await context.request.get(`/api/photo/${owner.id}`)).status();
  expect(await status()).toBe(404);
  await signInAs(context, { status: "pending" });
  expect(await status()).toBe(404);
  await signInAs(context);
  expect(await status()).toBe(200);
  await signInAs(context, { role: "admin" });
  const response = await context.request.get(`/api/photo/${owner.id}`);
  expect(response.status()).toBe(200);
  expect(response.headers()).toMatchObject({ "content-type": "image/webp", "cache-control": "private, no-store" });
});

test("admins cannot open other admins, bad ids are not found", async ({ page, context }) => {
  const other = await seedUser({ role: "admin" });
  await signInAs(context, { role: "admin" });
  for (const id of [other.id, "not-an-id", crypto.randomUUID()]) {
    expect((await page.goto(`/admin/members/${id}`))!.status()).toBe(404);
  }
});

test("security headers are present and the policy has a fresh nonce", async ({ request }) => {
  const [a, b] = [await request.get("/login"), await request.get("/login")];
  expect(a.headers()).toMatchObject({ "x-frame-options": "DENY", "x-content-type-options": "nosniff" });
  expect(a.headers()["x-powered-by"]).toBeUndefined();
  const nonce = (r: typeof a) => /'nonce-([^']+)'/.exec(r.headers()["content-security-policy"])![1];
  expect(nonce(a)).not.toBe(nonce(b));
  expect(await a.text()).toContain(`nonce="${nonce(a)}"`);
});
