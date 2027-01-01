import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { sessions } from "../src/db/schema";
import { db, expect, login, PASSWORD, seedUser, signInAs, test } from "./fixtures";

/** Counts page loads and gives the tab the event a real switch between tabs would. */
function watchLoads(page: Page) {
  let loads = 0;
  page.on("load", () => { loads += 1; });
  return () => loads;
}
const returnTo = async (page: Page) => {
  await page.evaluate(() => { window.dispatchEvent(new Event("focus")); document.dispatchEvent(new Event("visibilitychange")); });
  await page.waitForTimeout(1500);
};

test("a tab follows when another tab logs in as somebody else or logs out, without a loop", async ({ page, context }) => {
  const [member, admin] = [await seedUser({ fullName: "Member Mehta" }), await seedUser({ fullName: "Admin Amin", role: "admin" })];
  await login(page, member.mobile, PASSWORD);
  await expect(page).toHaveURL("/home");
  await page.goto("/profile");
  await expect(page.getByLabel("Full name")).toHaveValue("Member Mehta");
  const other = await context.newPage();
  // The login page sends people who are logged in away, so the other tab logs out first.
  await other.goto("/home");
  await other.setViewportSize({ width: 1280, height: 800 });
  await other.getByRole("button", { name: "Log out" }).click();
  await expect(other).toHaveURL("/login");
  await login(other, admin.mobile, PASSWORD);
  await expect(other).toHaveURL("/admin");
  const loads = watchLoads(page);
  await returnTo(page);
  await expect(page.getByLabel("Full name")).toHaveValue("Admin Amin");
  for (let i = 0; i < 3; i++) await returnTo(page);
  expect(loads()).toBe(1);

  await other.getByRole("button", { name: "Log out" }).click();
  await expect(other).toHaveURL("/login");
  await returnTo(page);
  await expect(page).toHaveURL("/login");
  const after = loads();
  for (let i = 0; i < 3; i++) await returnTo(page);
  expect(loads()).toBe(after);
});

test("the tab that logs in as somebody else itself keeps typed text", async ({ page }) => {
  const [member, admin] = [await seedUser(), await seedUser({ role: "admin" })];
  await page.setViewportSize({ width: 1280, height: 800 });
  await login(page, member.mobile, PASSWORD);
  await expect(page).toHaveURL("/home");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await login(page, admin.mobile, PASSWORD);
  await expect(page).toHaveURL("/admin");
  await page.getByRole("navigation").first().getByRole("link", { name: "My profile" }).click();
  await page.getByLabel("Full name").fill("Typed");
  for (let i = 0; i < 3; i++) await returnTo(page);
  await expect(page.getByLabel("Full name")).toHaveValue("Typed");
});

for (const session of ["new", "older than the cookie"] as const) {
  test(`typed text stays while the account is the same, also after a password change in another tab (session: ${session})`, async ({ page, context }) => {
    if (session === "new") {
      await login(page, (await seedUser()).mobile, PASSWORD);
      await expect(page).toHaveURL("/home");
    } else await signInAs(context);
    await page.goto("/profile");
    await page.getByLabel("Full name").fill("Typed");
    for (let i = 0; i < 3; i++) await returnTo(page);
    await expect(page.getByLabel("Full name")).toHaveValue("Typed");
    const other = await context.newPage();
    await other.goto("/change-password");
    await other.getByLabel("Current password").fill(PASSWORD);
    await other.getByLabel("New password").fill("12345678");
    await other.getByLabel("Repeat password").fill("12345678");
    await other.locator("main form button").last().click();
    await expect(other).toHaveURL("/home");
    await returnTo(page);
    await expect(page.getByLabel("Full name")).toHaveValue("Typed");
  });
}

test("a session older than the cookie also follows another login", async ({ page, context }) => {
  const user = await signInAs(context, { fullName: "Old Session" });
  const admin = await seedUser({ fullName: "Admin Amin", role: "admin" });
  await page.goto("/profile");
  await db.delete(sessions).where(eq(sessions.userId, user.id));
  const other = await context.newPage();
  await login(other, admin.mobile, PASSWORD);
  await expect(other).toHaveURL("/admin");
  await returnTo(page);
  await expect(page.getByLabel("Full name")).toHaveValue("Admin Amin");
});

test("the account cookie grants nothing, and a changed one does not cause a loop", async ({ page, context, baseURL }) => {
  const admin = await seedUser({ role: "admin" });
  const forge = (value: string) => context.addCookies([{ name: "account", value, url: baseURL! }]);
  await forge(admin.id);
  await page.goto("/admin");
  await expect(page).toHaveURL("/login");
  await signInAs(context, { fullName: "Member Mehta" });
  // Requests, not load events: the reload can come before the first load event.
  let requests = 0;
  page.on("request", (request) => { if (request.isNavigationRequest() && request.frame() === page.mainFrame()) requests += 1; });
  const loads = () => requests;
  expect((await page.goto("/admin"))!.status()).toBe(404);
  // The page reloads itself once, because the cookie names somebody else. After that it stays.
  await page.waitForTimeout(3000);
  for (let i = 0; i < 3; i++) await returnTo(page);
  expect(loads()).toBe(2);
  await page.goto("/profile");
  await page.waitForTimeout(1500);
  const before = loads();
  await forge("<script>");
  for (let i = 0; i < 4; i++) {
    await page.evaluate(() => { window.dispatchEvent(new Event("focus")); }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  expect(loads() - before).toBe(1);
  await expect(page.getByLabel("Full name")).toHaveValue("Member Mehta");
});

test("password hints and the refusal of the own number, in both languages", async ({ page, context, baseURL }) => {
  const own = { en: "Do not use your WhatsApp number as the password.", gu: "તમારો WhatsApp નંબર પાસવર્ડ તરીકે ન રાખો." };
  const hint = { en: "and not your WhatsApp number", gu: "અને તમારો WhatsApp નંબર નહીં" };
  for (const lang of ["en", "gu"] as const) {
    await context.clearCookies();
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    await page.goto("/register");
    await expect(page.getByText(hint[lang])).toBeVisible();
    const user = await signInAs(context);
    await page.goto("/change-password");
    await expect(page.getByText(hint[lang])).toBeVisible();
    await page.locator("[name=current]").fill(PASSWORD);
    await page.locator("[name=password]").fill(user.mobile);
    await page.locator("[name=passwordConfirm]").fill(user.mobile);
    await page.locator("main form button").last().click();
    await expect(page.getByText(own[lang])).toBeVisible();
    await expect(page.locator("[name=password]")).toHaveAttribute("aria-invalid", "true");
    await signInAs(context, { role: "admin" });
    await page.goto("/change-password");
    await expect(page.locator("[name=password]")).toBeVisible();
    await expect(page.getByText(hint[lang])).toHaveCount(0);
  }
});

test("the log marks the three warnings, names nobody for failed logins and fits 320 px", async ({ page, context, baseURL }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const member = await seedUser({ fullName: "Member Mehta" });
  await signInAs(context, { role: "admin" });
  await db.execute(`insert into audit_log (actor_id, target_id, action, detail) values
    (null, null, 'login_failures', '2001:db8:1234:5678::/64'), ('${member.id}', '${member.id}', 'invite_limit_reached', null),
    ('${member.id}', '${member.id}', 'view_limit_reached', null), ('${member.id}', '${member.id}', 'name_changed', 'A')`);
  for (const lang of ["en", "gu"]) {
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    await page.goto("/admin/log");
    const rows = page.locator("main li");
    const colours = await rows.evaluateAll((all) => all.map((e) => getComputedStyle(e).backgroundColor));
    expect(new Set(colours.slice(1)).size).toBe(1);
    expect(colours[0]).not.toBe(colours[1]);
    await expect(rows.last()).toContainText("(2001:db8:1234:5678::/64)");
    if (lang === "en") await expect(rows.last()).toContainText("Somebody tried to log in with many different numbers");
    await expect(rows.last().getByRole("link")).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  }
});

/** Logs this tab out and in again, the way a person would. */
async function switchTo(page: Page, user: { mobile: string; role: string }) {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  await login(page, user.mobile, PASSWORD);
  await expect(page).toHaveURL(user.role === "admin" ? "/admin" : "/home");
}

test("a login elsewhere while the page is still loading is noticed without touching the tab", async ({ page, context }) => {
  const [member, admin] = [await seedUser({ fullName: "Member Mehta" }), await seedUser({ fullName: "Admin Amin", role: "admin" })];
  const other = await context.newPage();
  await login(other, member.mobile, PASSWORD);
  await expect(other).toHaveURL("/home");
  let served = "";
  await page.route("**/profile", async (route) => {
    // The server has answered for the member, but the answer reaches the browser after the switch.
    const response = await route.fetch();
    served = await response.text();
    await switchTo(other, admin);
    await route.fulfill({ response });
  }, { times: 1 });
  const loads = watchLoads(page);
  await page.goto("/profile");
  expect(served).toContain("Member Mehta");
  await expect(page.getByLabel("Full name")).toHaveValue("Admin Amin");
  await page.waitForTimeout(1500);
  expect(loads()).toBeLessThanOrEqual(2);
});

test("a tab in the background waits, and leaves the page after a logout elsewhere once it is shown", async ({ page, context }) => {
  await login(page, (await seedUser()).mobile, PASSWORD);
  await expect(page).toHaveURL("/home");
  await page.goto("/profile");
  const show = (state: "hidden" | "visible") => page.evaluate((value) => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
  await show("hidden");
  const other = await context.newPage();
  await other.setViewportSize({ width: 1280, height: 800 });
  await other.goto("/home");
  await other.getByRole("button", { name: "Log out" }).click();
  await expect(other).toHaveURL("/login");
  const loads = watchLoads(page);
  await show("hidden");
  await page.waitForTimeout(1000);
  expect(loads()).toBe(0);
  await show("visible");
  await expect(page).toHaveURL("/login");
});

test("two tabs follow each other through repeated switches between the same accounts", async ({ page, context }) => {
  test.setTimeout(90_000);
  const [member, admin] = [await seedUser({ fullName: "Member Mehta" }), await seedUser({ fullName: "Admin Amin", role: "admin" })];
  const other = await context.newPage();
  await login(page, member.mobile, PASSWORD);
  await expect(page).toHaveURL("/home");
  await other.goto("/home");
  // Which tab switches, and to whom. The first tab also does it itself, twice in a row to the same person.
  const steps = [[other, admin], [other, member], [other, admin], [page, member], [other, admin], [page, admin], [page, member], [other, member], [other, admin]] as const;
  for (const [i, [tab, user]] of steps.entries()) {
    await switchTo(tab, user);
    const follower = tab === page ? other : page;
    const name = user === admin ? "Admin Amin" : "Member Mehta";
    const loads = watchLoads(follower);
    await returnTo(follower);
    await returnTo(follower);
    expect([i, loads() <= 1]).toEqual([i, true]);
    await follower.goto("/profile");
    await expect(follower.getByLabel("Full name")).toHaveValue(name);
    // Without another switch it stays quiet and keeps what is typed.
    await follower.getByLabel("Full name").fill("Typed");
    await returnTo(follower);
    await expect(follower.getByLabel("Full name")).toHaveValue("Typed");
    await follower.reload();
    await tab.bringToFront();
  }
});

test("each switch between the same two accounts reloads the tab again", async ({ page, context }) => {
  test.setTimeout(90_000);
  const [member, admin] = [await seedUser({ fullName: "Member Mehta" }), await seedUser({ fullName: "Admin Amin", role: "admin" })];
  await login(page, member.mobile, PASSWORD);
  await expect(page).toHaveURL("/home");
  await page.goto("/profile");
  const other = await context.newPage();
  await other.goto("/home");
  const loads = watchLoads(page);
  for (const [i, user] of [admin, member, admin, member].entries()) {
    await switchTo(other, user);
    await returnTo(page);
    await expect(page.getByLabel("Full name")).toHaveValue(user === admin ? "Admin Amin" : "Member Mehta");
    expect(loads()).toBe(i + 1);
  }
});
