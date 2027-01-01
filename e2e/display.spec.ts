import type { Page } from "@playwright/test";
import { db, expect, seedBooking, seedEquipment, seedPost, seedUser, signInAs, test } from "./fixtures";
import { calendarDays } from "../src/db/schema";
import { today } from "../src/lib/calendar";

const overflow = (page: Page) => page.evaluate(() => {
  const width = document.documentElement.clientWidth;
  const wide = [...document.querySelectorAll("body *")]
    .filter((e) => e.getBoundingClientRect().right > width + 1).slice(0, 3)
    .map((e) => `${e.tagName}: ${e.textContent?.slice(0, 40)}`);
  return document.documentElement.scrollWidth > width ? wide : [];
});

for (const width of [320, 360]) {
  for (const lang of ["gu", "en"]) {
    test(`no sideways scrolling at ${width}px in ${lang}`, async ({ page, context, baseURL }) => {
      test.setTimeout(90_000); // Many pages; slow computers need more than the usual 30 s.
      await page.setViewportSize({ width, height: 640 });
      await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
      const found: Record<string, string[]> = {};
      const visit = async (path: string, name = path) => {
        await page.goto(path);
        const wide = await overflow(page);
        if (wide.length) found[name] = wide;
      };
      for (const path of ["/", "/login", "/register", "/missing"]) await visit(path);
      const target = await seedUser({ status: "pending", fullName: "Rameshchandra Bhagvanbhai Prajapati" });
      await signInAs(context, { status: "rejected", statusReason: "The number could not be verified" });
      for (const path of ["/home", "/profile", "/change-password", "/equipment", "/calendar", "/members", "/requirements"]) await visit(path);
      const listed = await seedUser({
        fullName: "Rameshchandra Bhagvanbhai Prajapati", categoryIds: [1, 2, 3, 4, 5, 6],
        profile: { email: "rameshchandra.bhagvanbhai.prajapati@example-photography.com", bio: "Weddings", experienceYears: 12,
          instagram: "https://www.instagram.com/x", facebook: "https://www.facebook.com/x", software: ["Lightroom", "DaVinci Resolve"] },
      });
      await seedEquipment(listed.id, `Sony ${"W".repeat(75)}`, "Canon RF 24-70mm f/2.8 L IS USM");
      await db.insert(calendarDays).values({ userId: listed.id, day: today(), status: "available" });
      const user = await signInAs(context);
      await seedEquipment(user.id, `Sony ${"W".repeat(75)}`);
      for (const path of ["/home", "/equipment", "/calendar", "/members", `/members?date=${today()}`, "/members?date=bad"]) await visit(path);
      await visit(`/members/${listed.id}`, "/members/[id]");
      const long = { area: "W".repeat(80), note: "W".repeat(600), peopleNeeded: 3 };
      const [theirs, invited, own] = [await seedPost(listed.id, long), await seedPost(listed.id, long), await seedPost(user.id, long)];
      await seedBooking(theirs, user.id, "confirmed");
      await seedBooking(invited, user.id, "selected", true);
      await seedPost(listed.id, { area: long.area });
      for (const status of ["interested", "selected"] as const) await seedBooking(own, (await seedUser({ fullName: "W".repeat(80) })).id, status);
      await seedBooking(own, listed.id, "confirmed");
      for (const path of ["/home", "/requirements", "/requirements/new", "/portfolio", "/requirements/posts", "/requirements/jobs", "/requirements?date=bad", "/notifications"]) await visit(path);
      for (const [name, post] of Object.entries({ theirs, invited, own })) {
        await visit(`/requirements/${post.id}`, name);
        if (width === 320) await page.screenshot({ path: `test-results/shots/${lang}-${name}.png`, fullPage: true });
      }
      await page.locator("details").first().locator("summary").click();
      if ((await overflow(page)).length) found["own, cancel opened"] = await overflow(page);
      await visit(`/members/${listed.id}`, "/members/[id] with invitation");
      await signInAs(context, { role: "admin" });
      await db.execute(`insert into audit_log (actor_id, target_id, action, detail) values ('${user.id}', '${user.id}', 'name_changed', '${"W".repeat(120)}')`);
      for (const path of ["/admin", "/admin/lists", "/admin/log"]) await visit(path);
      await visit(`/admin/members/${target.id}`, "/admin/members/[id]");
      expect(found).toEqual({});
    });
  }
}

for (const width of [320, 360, 390]) {
  test(`one-word buttons are not split at ${width}px`, async ({ page, context, baseURL }) => {
    test.setTimeout(90_000); // Many pages; slow computers need more than the usual 30 s.
    await page.setViewportSize({ width, height: 640 });
    const target = await seedUser({ status: "pending" });
    const admin = await signInAs(context, { role: "admin" });
    await seedEquipment(admin.id, `Canon ${"RF24-70mm".repeat(8)}`, "Sony A7");
    const [own, invited] = [await seedPost(admin.id), await seedPost((await seedUser()).id)];
    await seedBooking(own, (await seedUser()).id, "interested");
    await seedBooking(invited, admin.id, "selected", true);
    const split: string[] = [];
    for (const lang of ["en", "gu"]) {
      await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
      for (const path of ["/admin", "/admin/lists", `/admin/members/${target.id}`, "/profile", "/equipment", "/calendar", "/members",
        "/requirements", "/requirements/new", "/portfolio", "/requirements/posts", "/requirements/jobs", "/notifications", `/requirements/${own.id}`, `/requirements/${invited.id}`, "/admin/log"]) {
        await page.goto(path);
        split.push(...await page.evaluate((where) => [...document.querySelectorAll("button:not(.day), .btn")].filter((button) => {
          if (/\s/.test(button.textContent!.trim())) return false;
          const range = document.createRange();
          range.selectNodeContents(button);
          return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size > 1;
        }).map((button) => `${where}: ${button.textContent}`), `${lang} ${path.replace(/[0-9a-f-]{36}/, "[id]")}`));
      }
    }
    expect([...new Set(split)]).toEqual([]);
  });
}

test("an unbroken 80-character name and a long reason do not break small screens", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const long = { fullName: "W".repeat(80), status: "rejected" as const, statusReason: "x".repeat(300) };
  const target = await seedUser(long);
  const found: Record<string, string[]> = {};
  await signInAs(context, long);
  for (const path of ["/home", "/profile"]) {
    await page.goto(path);
    if ((await overflow(page)).length) found[path] = await overflow(page);
  }
  await signInAs(context, { role: "admin" });
  for (const path of ["/admin", `/admin/members/${target.id}`]) {
    await page.goto(path);
    if ((await overflow(page)).length) found[path.replace(target.id, "[id]")] = await overflow(page);
  }
  expect(found).toEqual({});
});

test("Gujarati is the default and the switch is remembered", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/login");
  await expect(page.locator("html")).toHaveAttribute("lang", "gu");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("લૉગ ઇન કરો");
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Log in");
  await page.goto("/register");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
});

test("switching the language keeps what was typed", async ({ page }) => {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Asha");
  await page.getByRole("button", { name: "ગુજરાતી" }).click();
  await expect(page.locator("html")).toHaveAttribute("lang", "gu");
  await expect(page.getByLabel("પૂરું નામ")).toHaveValue("Asha");
});

test("log in with the keyboard only, with a visible focus mark", async ({ page }) => {
  const user = await seedUser();
  await page.goto("/login");
  await page.getByRole("link", { name: /KPA/ }).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("WhatsApp number")).toBeFocused();
  expect(await page.getByLabel("WhatsApp number").evaluate((e) => getComputedStyle(e).outlineStyle)).toBe("solid");
  await page.keyboard.type(user.mobile);
  await page.keyboard.press("Tab");
  await page.keyboard.type("Correct-horse-7");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL("/home");
});

test("every form control has a label", async ({ page, context }) => {
  const target = await seedUser();
  const unlabelled = () => page.evaluate(() =>
    [...document.querySelectorAll<HTMLInputElement>("input:not([type=hidden]), select, textarea")]
      .filter((e) => !e.labels?.length && !e.getAttribute("aria-label")).map((e) => e.name));
  for (const path of ["/login", "/register"]) {
    await page.goto(path);
    expect(await unlabelled()).toEqual([]);
  }
  const admin = await signInAs(context, { role: "admin" });
  await seedPost(admin.id);
  for (const path of ["/requirements", "/requirements/new", "/portfolio", `/members/${target.id}`, "/profile", "/equipment", "/calendar", "/members", "/change-password", "/admin", "/admin/lists", `/admin/members/${target.id}`]) {
    await page.goto(path);
    expect(await unlabelled()).toEqual([]);
  }
});
