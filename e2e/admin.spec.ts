import { eq } from "drizzle-orm";
import { users } from "../src/db/schema";
import { db, expect, login, seedEquipment, seedUser, signInAs, test } from "./fixtures";

const member = async (id: string) => (await db.select().from(users).where(eq(users.id, id)))[0];

test.beforeEach(({ context }) => signInAs(context, { role: "admin", fullName: "Boss" }).then(() => undefined));

test("approve, suspend and reactivate a member", async ({ page }) => {
  const target = await seedUser({ status: "pending", fullName: "Asha Patel" });
  await page.goto("/admin?status=pending");
  await page.getByRole("link", { name: /Asha Patel/ }).click();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Call the member first, then tick this box.")).toBeVisible();
  expect((await member(target.id)).status).toBe("pending");
  await page.getByLabel(/I called this number/).check();
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText("This is required.")).toBeVisible();
  expect((await member(target.id)).status).toBe("approved");
  await page.getByLabel("Reason").fill("Membership ended");
  await page.getByRole("button", { name: "Suspend" }).click();
  await expect(page.getByText("Suspended", { exact: true })).toBeVisible();
  await expect(page.getByText("Membership ended")).toBeVisible();
  await expect(page.getByLabel(/I called this number/)).not.toBeChecked();
  await page.getByLabel(/I called this number/).check();
  await page.getByRole("button", { name: "Reactivate" }).click();
  await expect(page.getByText("Approved", { exact: true })).toBeVisible();
  expect(await member(target.id)).toMatchObject({ status: "approved", statusReason: null });
});

test("reject needs a reason; an outdated page reports the change", async ({ page }) => {
  const target = await seedUser({ status: "pending" });
  await page.goto(`/admin/members/${target.id}`);
  await db.update(users).set({ status: "approved" }).where(eq(users.id, target.id));
  await page.getByLabel("Reason").fill("Unknown person");
  await page.getByRole("button", { name: "Reject" }).click();
  await expect(page.getByText("This member's status has already changed.")).toBeVisible();
  expect((await member(target.id)).status).toBe("approved");
});

test("filter, search and page through the list", async ({ page }) => {
  for (let i = 1; i <= 21; i++) await seedUser({ fullName: `Person ${String(i).padStart(2, "0")}`, status: "pending" });
  const target = await seedUser({ fullName: "આશા પટેલ" });
  await page.goto("/admin");
  await expect(page.getByText("Page 1 / 2")).toBeVisible();
  await page.getByRole("link", { name: "Waiting for approval (21)" }).click();
  await expect(page).toHaveURL("/admin?status=pending");
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL("/admin?status=pending&page=2");
  await expect(page.getByText("Person 01")).toBeVisible();
  await page.goto("/admin");
  await page.getByRole("searchbox").fill(target.mobile);
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByText("આશા પટેલ")).toBeVisible();
  await expect(page.getByText(/Person \d/)).toHaveCount(0);
  await page.getByRole("searchbox").fill("nobody");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("No members match this view.")).toBeVisible();
  for (const odd of ["?page=-1", "?page=abc", "?page=99999999999999999999", "?status=x", "?q=a&q=b", "?q=%00%25"]) {
    expect((await page.goto(`/admin${odd}`))!.status()).toBe(200);
  }
});

test("edit a member, change the number", async ({ page }) => {
  const target = await seedUser();
  await page.goto(`/admin/members/${target.id}`);
  await page.getByLabel("Full name").fill("New Name");
  await page.getByRole("button", { name: "Save" }).first().click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("New Name");
  await page.getByLabel("Change WhatsApp number").fill("+91 92222 22222");
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(page.getByText("Tick the box to confirm.")).toBeVisible();
  await expect(page.getByLabel("Change WhatsApp number")).toHaveValue("9222222222");
  await page.getByLabel(/I confirmed this change/).check();
  await page.getByRole("button", { name: "Save" }).last().click();
  await expect(page.getByRole("link", { name: "9222222222" })).toBeVisible();
});

test("the suspend form says what happens to posts and bookings", async ({ page }) => {
  const target = await seedUser();
  await page.goto(`/admin/members/${target.id}`);
  await expect(page.getByText("cancels their upcoming posts and bookings")).toBeVisible();
});

test("remove one item from a member's equipment", async ({ page }) => {
  const target = await seedUser();
  await seedEquipment(target.id, "Sony A7", "Canon R5");
  await page.goto(`/admin/members/${target.id}`);
  await page.getByRole("button", { name: "Remove: Sony A7" }).click();
  await expect(page.getByText("Sony A7")).toHaveCount(0);
  await expect(page.getByText("Canon R5")).toBeVisible();
});

test("a temporary password is shown once and works", async ({ page, browser, baseURL }) => {
  const target = await seedUser();
  await page.goto(`/admin/members/${target.id}`);
  await page.getByRole("button", { name: "Create temporary password" }).click();
  const password = (await page.locator("code").textContent())!;
  await page.reload();
  await expect(page.locator("code")).toHaveCount(0);
  const other = await browser.newContext({ baseURL });
  await other.addCookies([{ name: "lang", value: "en", url: baseURL! }]);
  const memberPage = await other.newPage();
  await login(memberPage, target.mobile, password);
  await expect(memberPage).toHaveURL("/change-password");
  await other.close();
});

test("delete needs the tick", async ({ page }) => {
  const target = await seedUser();
  await page.goto(`/admin/members/${target.id}`);
  await page.getByRole("button", { name: "Delete member" }).click();
  await expect(page.getByText("Tick the box to confirm.")).toBeVisible();
  expect(await member(target.id)).toBeDefined();
  await page.getByLabel("Yes, delete this member permanently").check();
  await page.getByRole("button", { name: "Delete member" }).click();
  await expect(page).toHaveURL("/admin");
  expect(await member(target.id)).toBeUndefined();
  expect((await page.goto(`/admin/members/${target.id}`))!.status()).toBe(404);
});

test("an admin who lost the role gets not found from an open page, and nothing changes", async ({ page }) => {
  const target = await seedUser({ status: "pending" });
  await page.goto(`/admin/members/${target.id}`);
  await db.update(users).set({ role: "member" }).where(eq(users.role, "admin"));
  await page.getByRole("button", { name: "Approve" }).click();
  await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  expect((await member(target.id)).status).toBe("pending");
});

test("add, hide and show a city; the register form follows", async ({ page, browser, baseURL }) => {
  const cityOffered = async () => {
    const visitor = await browser.newContext({ baseURL });
    const visitorPage = await visitor.newPage();
    await visitorPage.goto("/register");
    const count = await visitorPage.locator("select option", { hasText: "દ્વારકા" }).count();
    await visitor.close();
    return count === 1;
  };
  await page.goto("/admin/lists");
  const section = page.locator("section", { has: page.getByRole("heading", { name: "Cities" }) });
  const add = async () => {
    await section.getByLabel("Name in English").fill("Dwarka");
    await section.getByLabel("Name in Gujarati").fill("દ્વારકા");
    await section.getByRole("button", { name: "Add" }).click();
  };
  await add();
  await expect(section.getByText("Saved.", { exact: true })).toBeVisible();
  await expect(section.getByLabel("Name in English")).toHaveValue("");
  expect(await cityOffered()).toBe(true);
  await add();
  await expect(section.getByText("This name is already in the list.")).toBeVisible();
  await section.getByRole("button", { name: "Hide: Dwarka" }).click();
  await expect(section.getByRole("button", { name: "Show: Dwarka" })).toBeVisible();
  expect(await cityOffered()).toBe(false);
  await section.getByRole("button", { name: "Show: Dwarka" }).click();
  await expect(section.getByRole("button", { name: "Hide: Dwarka" })).toBeVisible();
  expect(await cityOffered()).toBe(true);
});
