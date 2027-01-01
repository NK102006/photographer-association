import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { bookings, users } from "../src/db/schema";
import { db, expect, login, PASSWORD, seedBooking, seedPost, seedUser, signInAs, test } from "./fixtures";

const LARGE = { width: 1280, height: 800 };
const SMALL = { width: 360, height: 640 };

const own = ["/profile", "/equipment", "/change-password"];
const ownApproved = ["/profile", "/portfolio", "/equipment", "/change-password"];
const work = ["/requirements", "/requirements/posts", "/requirements/jobs", "/members", "/notifications", "/calendar"];
const roles = {
  pending: { user: { status: "pending" }, links: ["/home", "/calendar", ...own], tabs: ["/home", "/profile", "/equipment", "/calendar"] },
  rejected: { user: { status: "rejected" }, links: ["/home", "/calendar", ...own], tabs: ["/home", "/profile", "/equipment", "/calendar"] },
  approved: { user: {}, links: ["/home", ...work, ...ownApproved], tabs: ["/home", "/requirements", "/members", "/calendar"] },
  admin: {
    user: { role: "admin" }, links: ["/admin", "/admin/lists", "/admin/log", ...work, ...ownApproved],
    tabs: ["/admin", "/requirements", "/members", "/calendar"],
  },
} as const;

const mainNav = (page: Page) => page.getByRole("navigation", { name: "Main pages" });
const menu = (page: Page) => page.locator("#menu");
const menuButton = (page: Page) => page.getByRole("button", { name: "Menu" });
const hrefs = (scope: ReturnType<Page["locator"]>) =>
  scope.getByRole("link").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
const box = async (scope: ReturnType<Page["locator"]>) => (await scope.boundingBox())!;

for (const [name, { user, links, tabs }] of Object.entries(roles)) {
  test(`${name}: the sidebar and the menu hold exactly the pages for this person, and every link opens`, async ({ page, context }) => {
    await signInAs(context, user);
    await page.setViewportSize(LARGE);
    await page.goto("/profile");
    expect(await hrefs(mainNav(page))).toEqual(links);
    await expect(menuButton(page)).toBeHidden();
    await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "ગુજરાતી" })).toHaveCount(1);
    for (const href of links) {
      await page.goto("/profile");
      await mainNav(page).locator(`a[href="${href}"]`).click();
      await expect(page).toHaveURL(href);
      await expect(mainNav(page).locator("[aria-current]")).toHaveCount(1);
      await expect(mainNav(page).locator(`a[href="${href}"]`)).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("heading", { level: 1 })).not.toHaveText("Page not found");
    }

    await page.setViewportSize(SMALL);
    await page.goto("/profile");
    expect(await hrefs(mainNav(page))).toEqual(tabs);
    await expect(page.getByRole("banner").getByRole("link", { name: /^Notifications/ })).toHaveCount(user && "status" in user ? 0 : 1);
    await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(0);
    await menuButton(page).click();
    expect(await hrefs(menu(page))).toEqual(links);
    await expect(menu(page).getByRole("button", { name: "Log out" })).toBeVisible();
  });
}

test("signed out or with a temporary password there is only the simple top bar", async ({ page, context }) => {
  const simple = async (path: string, logout: number) => {
    for (const size of [LARGE, SMALL]) {
      await page.setViewportSize(size);
      await page.goto(path);
      await expect(mainNav(page)).toHaveCount(0);
      await expect(page.locator("#menu")).toHaveCount(0);
      expect(await hrefs(page.getByRole("banner"))).toEqual(["/"]);
      await expect(page.getByRole("button", { name: "ગુજરાતી" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(logout);
    }
  };
  for (const path of ["/", "/login", "/register", "/missing"]) await simple(path, 0);
  for (const role of ["member", "admin"] as const) {
    await signInAs(context, { role, mustChangePassword: true });
    await simple("/change-password", 1);
  }
});

for (const [size, view] of Object.entries({ large: LARGE, small: SMALL })) {
  test(`the navigation follows logging in, a new password and logging out without a reload (${size})`, async ({ page }) => {
    await page.setViewportSize(view);
    const user = await seedUser({ mustChangePassword: true });
    await login(page, user.mobile, PASSWORD);
    await expect(page).toHaveURL("/change-password");
    await expect(mainNav(page)).toHaveCount(0);
    await page.getByLabel(/^(Current|Temporary)/).fill(PASSWORD);
    const fresh = page.locator('input[autocomplete="new-password"]');
    await fresh.nth(0).fill("Another-horse-8");
    await fresh.nth(1).fill("Another-horse-8");
    await page.locator("main form button").last().click();
    await expect(page).toHaveURL("/home");
    await expect(mainNav(page)).toBeVisible();
    if (size === "small") await menuButton(page).click();
    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL("/login");
    await expect(mainNav(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Log out" })).toHaveCount(0);
  });
}

test("a page inside a section marks that section only", async ({ page, context }) => {
  const member = await seedUser();
  await signInAs(context, { role: "admin" });
  const post = await seedPost(member.id);
  const pages = {
    [`/admin/members/${member.id}`]: "/admin", "/admin?status=pending": "/admin", "/admin/lists": "/admin/lists", "/admin/log": "/admin/log",
    [`/members/${member.id}`]: "/members", "/requirements/new": "/requirements", "/requirements/posts": "/requirements/posts", "/requirements/jobs": "/requirements/jobs",
    [`/requirements/${post.id}`]: "/requirements",
  };
  const marked = () => page.locator("header nav [aria-current], nav.fixed [aria-current]").evaluateAll((all) =>
    all.filter((e) => e.checkVisibility()).map((e) => [e.getAttribute("href"), e.getAttribute("aria-current")]));
  for (const [path, href] of Object.entries(pages)) {
    await page.setViewportSize(LARGE);
    await page.goto(path);
    expect([path, await marked()]).toEqual([path, [[href, "page"]]]);
    await page.setViewportSize(SMALL);
    expect([path, await marked()]).toEqual([path, ["/admin/lists", "/admin/log", "/requirements/posts", "/requirements/jobs"].includes(href) ? [] : [[href, "page"]]]);
    await menuButton(page).click();
    await expect(menu(page).locator("[aria-current]")).toHaveCount(1);
    await expect(menu(page).locator("[aria-current]")).toHaveAttribute("href", href);
    await page.keyboard.press("Escape");
  }
});

test("the sidebar starts at 1024px and stays in view with everything reachable", async ({ page, context }) => {
  await signInAs(context, { role: "admin" });
  await page.setViewportSize({ width: 1023, height: 700 });
  await page.goto("/admin/lists");
  await expect(menuButton(page)).toBeVisible();
  await expect(mainNav(page)).toHaveCount(1);
  await page.setViewportSize({ width: 1024, height: 500 });
  await expect(menuButton(page)).toBeHidden();
  await expect(mainNav(page)).toHaveCount(1);
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(200);
  // Scroll positions can be fractions of a pixel.
  expect(Math.abs((await box(page.getByRole("banner"))).y)).toBeLessThan(1);
  const logout = page.getByRole("button", { name: "Log out" });
  await logout.scrollIntoViewIfNeeded();
  await expect(logout).toBeInViewport({ ratio: 1 });
});

test("the menu opens and closes with the keyboard, a click outside and a chosen page", async ({ page, context }) => {
  await signInAs(context);
  await page.setViewportSize(SMALL);
  await page.goto("/home");
  await expect(menu(page)).toBeHidden();

  await menuButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(menu(page).getByRole("link").first()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(menuButton(page)).toBeFocused();

  await menuButton(page).click();
  await expect(menu(page)).toBeVisible();
  await page.mouse.click(180, 90);
  await expect(menu(page)).toBeHidden();

  await menuButton(page).click();
  await menuButton(page).click();
  await expect(menu(page)).toBeHidden();

  await menuButton(page).click();
  await menu(page).getByRole("link", { name: "Equipment" }).click();
  await expect(page).toHaveURL("/equipment");
  await expect(menu(page)).toBeHidden();
  // Also when the chosen page is the one already open.
  await menuButton(page).click();
  await menu(page).getByRole("link", { name: "Equipment" }).click();
  await expect(menu(page)).toBeHidden();

  await menuButton(page).click();
  await mainNav(page).getByRole("link", { name: "Home" }).click();
  await expect(page).toHaveURL("/home");
  await expect(menu(page)).toBeHidden();
});

test("the unread count is in the sidebar, on the bell and in the menu, and goes away once seen", async ({ page, context }) => {
  const poster = await seedUser();
  const user = await signInAs(context, { categoryIds: [2] });
  await seedBooking(await seedPost(poster.id), user.id, "selected", true);
  await seedBooking(await seedPost(user.id), poster.id, "interested");
  await page.setViewportSize(LARGE);
  await page.goto("/home");
  await expect(mainNav(page).getByRole("link", { name: "Notifications: 2" })).toHaveText(/2$/);
  await page.setViewportSize(SMALL);
  await expect(page.getByRole("banner").getByRole("link", { name: "Notifications: 2" })).toHaveText("2");
  await menuButton(page).click();
  await menu(page).getByRole("link", { name: "Notifications: 2" }).click();
  await expect(page).toHaveURL("/notifications");
  // The invitation still waits for an answer.
  await expect(page.getByRole("banner").getByRole("link", { name: "Notifications: 1" })).toBeVisible();
  await db.update(bookings).set({ status: "declined", seen: true }).where(eq(bookings.memberId, user.id));
  await page.reload();
  await expect(page.getByRole("banner").getByRole("link", { name: "Notifications: 0" })).toHaveText("");
});

test("opening other pages does not mark notifications as read", async ({ page, context }) => {
  const poster = await seedUser();
  const user = await signInAs(context, { categoryIds: [2] });
  await seedBooking(await seedPost(user.id), poster.id, "interested");
  for (const size of [LARGE, SMALL]) {
    await page.setViewportSize(size);
    await page.goto("/home", { waitUntil: "networkidle" });
    if (size === SMALL) await menuButton(page).click();
    await page.waitForLoadState("networkidle");
  }
  expect((await db.select().from(bookings))[0].seen).toBe(false);
});

test("a member suspended while a page is open loses the navigation on the next page", async ({ page, context }) => {
  const user = await signInAs(context);
  await page.setViewportSize(LARGE);
  await page.goto("/home");
  await db.update(users).set({ status: "suspended" }).where(eq(users.id, user.id));
  await page.goto("/home");
  await expect(page).toHaveURL("/login");
  await expect(mainNav(page)).toHaveCount(0);
});

test("the skip link comes first, is visible when focused and leads past the navigation", async ({ page, context }) => {
  const check = async (path: string) => {
    for (const size of [LARGE, SMALL]) {
      await page.setViewportSize(size);
      await page.goto(path);
      await page.keyboard.press("Tab");
      const skip = page.getByRole("link", { name: "Skip to content" });
      await expect(skip).toBeFocused();
      const { width, height, x, y } = await box(skip);
      expect(width).toBeGreaterThan(80);
      expect(height).toBeGreaterThan(24);
      const padding = await skip.evaluate((e) => [getComputedStyle(e).paddingLeft, getComputedStyle(e).paddingTop].map(parseFloat));
      expect(Math.min(...padding), "space around the text").toBeGreaterThan(0);
      expect(await skip.evaluate((e, at) => document.elementFromPoint(at[0], at[1]) === e, [x + width / 2, y + height / 2])).toBe(true);
      await page.keyboard.press("Enter");
      await expect(page.locator("#content")).toBeFocused();
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => !!document.activeElement!.closest("main"))).toBe(true);
    }
  };
  await check("/login");
  await signInAs(context);
  await check("/members");
});

test("keyboard focus is visible on the sidebar, the tabs and the menu", async ({ page, context }) => {
  await signInAs(context);
  const outline = () => page.evaluate(() => {
    const { outlineStyle, outlineWidth } = getComputedStyle(document.activeElement!);
    return `${document.activeElement!.textContent}: ${outlineStyle} ${outlineWidth}`;
  });
  await page.setViewportSize(LARGE);
  await page.goto("/home");
  await page.keyboard.press("Tab");
  for (let i = 0; i < 11; i++) {
    await page.keyboard.press("Tab");
    expect(await outline()).toMatch(/: solid 3px$/);
  }
  await page.setViewportSize(SMALL);
  await page.goto("/calendar");
  await mainNav(page).getByRole("link").first().focus();
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("Tab");
    expect(await outline()).toMatch(/: solid 3px$/);
  }
  await page.keyboard.press("Enter");
  for (let i = 0; i < 9; i++) {
    await page.keyboard.press("Tab");
    expect(await outline()).toMatch(/: solid 3px$/);
    expect(await page.evaluate(() => !!document.activeElement!.closest("#menu"))).toBe(true);
  }
});

for (const lang of ["en", "gu"]) {
  test(`the tabs and the menu fit from 320px in ${lang}`, async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    await signInAs(context, { role: "admin" });
    for (const width of [320, 360, 768, 1023]) {
      await page.setViewportSize({ width, height: 568 });
      await page.goto("/calendar");
      const bar = page.locator("nav.fixed");
      const clipped = await bar.locator("a, button").evaluateAll((tabs) =>
        tabs.filter((e) => e.scrollWidth > e.clientWidth || e.getBoundingClientRect().height < 44).map((e) => e.textContent));
      expect([width, clipped]).toEqual([width, []]);
      const bottom = await box(bar);
      expect(Math.round(bottom.y + bottom.height)).toBe(568);
      await bar.getByRole("button").click();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      const opened = await box(menu(page));
      expect(opened.x).toBe(0);
      expect(opened.width).toBe(width);
      expect(opened.y).toBeGreaterThan(40);
      expect(opened.y + opened.height).toBeLessThanOrEqual(bottom.y + 1);
      const last = menu(page).getByRole("button");
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport({ ratio: 1 });
      // The end of the page is not hidden behind the tabs.
      await page.keyboard.press("Escape");
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      const main = await box(page.locator("main .panel").last());
      expect(main.y + main.height).toBeLessThan(bottom.y);
    }
  });
}

test("page and sidebar scroll by wheel and keyboard, and only wide screens stop at the edge", async ({ page, context }) => {
  await signInAs(context, { role: "admin" });
  const edge = () => page.evaluate(() => [getComputedStyle(document.documentElement).overscrollBehaviorY, getComputedStyle(document.querySelector("header")!).overscrollBehaviorY]);
  await page.setViewportSize(SMALL);
  await page.goto("/profile");
  expect(await edge()).toEqual(["auto", "auto"]);
  // Too low for the whole menu, so the sidebar has to scroll by itself.
  await page.setViewportSize({ width: 1280, height: 400 });
  await page.goto("/profile");
  expect(await edge()).toEqual(["none", "none"]);
  expect(await page.evaluate(() => [document.documentElement, document.querySelector("header")!].map((e) => getComputedStyle(e).scrollbarWidth))).toEqual(["none", "none"]);
  const pageTop = () => page.evaluate(() => scrollY);
  const sideTop = () => page.locator("header").first().evaluate((e) => e.scrollTop);
  await page.mouse.move(800, 200);
  await page.mouse.wheel(0, 300);
  await expect.poll(pageTop).toBeGreaterThan(100);
  expect(await sideTop()).toBe(0);
  await page.mouse.wheel(0, -2000);
  await expect.poll(pageTop).toBe(0);
  await page.locator("h1").click();
  await page.keyboard.press("PageDown");
  await expect.poll(pageTop).toBeGreaterThan(100);
  await page.keyboard.press("Home");
  await expect.poll(pageTop).toBe(0);
  await page.mouse.move(100, 200);
  await page.mouse.wheel(0, 2000);
  await expect.poll(sideTop).toBeGreaterThan(50);
  await page.mouse.wheel(0, 2000);
  await page.waitForTimeout(500);
  expect(await pageTop()).toBe(0);
  await page.mouse.wheel(0, -4000);
  await expect.poll(sideTop).toBe(0);
  // Tab alone reaches the end of the menu and brings it into view.
  await page.locator("header a").first().focus();
  for (let i = 0; i < 30 && !(await page.locator("header").getByRole("button", { name: "Log out" }).evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  expect(await sideTop()).toBeGreaterThan(50);
  const last = page.locator("header").getByRole("button", { name: "Log out" });
  await last.focus();
  await expect(last).toBeInViewport();
});
