import { eq } from "drizzle-orm";
import { calendarDays, users } from "../src/db/schema";
import { formatDay, lastDay, MONTHS, today } from "../src/lib/calendar";
import { db, expect, seedEquipment, seedUser, signInAs, snapshot, test } from "./fixtures";

/** A day in the middle of next month, so tests do not depend on the date they run. */
const nextMonth = (date: number) => {
  const [year, month] = today().split("-").map(Number);
  return new Date(Date.UTC(year, month, date)).toISOString().slice(0, 10);
};
const mark = (userId: string, day: string, status: "available" | "booked") => db.insert(calendarDays).values({ userId, day, status });

test("equipment: add, see errors, add another brand, remove", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/equipment");
  await expect(page.getByText("No equipment added yet.")).toBeVisible();
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("This is required.").first()).toBeVisible();
  await expect(page.getByLabel("Type")).toBeFocused();
  await page.getByLabel("Type").selectOption("camera");
  await page.getByLabel("Brand", { exact: true }).selectOption("Sony");
  await expect(page.getByLabel("Brand name")).toBeHidden();
  await page.getByLabel("Model").fill("A7 IV");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("Sony A7 IV")).toBeVisible();
  await expect(page.getByLabel("Model")).toHaveValue("");

  await page.getByLabel("Type").selectOption("drone");
  await page.getByLabel("Brand", { exact: true }).selectOption("other");
  await expect(page.getByLabel("Brand name")).toBeVisible();
  await page.getByLabel("Model").fill("Mini 4 Pro");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByLabel("Brand name")).toBeFocused();
  await expect(page.getByLabel("Model")).toHaveValue("Mini 4 Pro");
  await page.getByLabel("Brand name").fill("DJI");
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByText("DJI Mini 4 Pro")).toBeVisible();
  await page.getByRole("button", { name: "Remove: Sony A7 IV" }).click();
  await expect(page.getByText("Sony A7 IV")).toHaveCount(0);
  await expect(page.getByText("DJI Mini 4 Pro")).toBeVisible();
});

test("equipment: removing too often shows a message, which goes away once it works again", async ({ page, context }) => {
  const user = await signInAs(context);
  await seedEquipment(user.id, "Sony A7");
  const message = page.getByText("Too many attempts. Please wait a while and try again.");
  await page.goto("/equipment");
  await expect(message).toHaveCount(0);
  await db.execute(`insert into rate_limits values ('work:${user.id}', 120, now() + interval '10 minutes')`);
  await page.getByRole("button", { name: "Remove: Sony A7" }).click();
  await expect(message).toBeVisible();
  await expect(page.getByText("Sony A7")).toBeVisible();
  await db.execute("delete from rate_limits");
  await page.getByRole("button", { name: "Remove: Sony A7" }).click();
  await expect(page.getByText("No equipment added yet.")).toBeVisible();
  await expect(message).toHaveCount(0);
});

test("calendar with the keyboard only: choose dates across months, mark, change and clear", async ({ page, context }) => {
  const user = await signInAs(context);
  await page.goto("/calendar");
  const [a, b] = [nextMonth(15), nextMonth(16)];
  const cell = (day: string, state: string) => page.getByRole("button", { name: `${formatDay(day, "en")}: ${state}` });
  const press = async (name: string) => {
    const button = page.getByRole("button", { name, exact: true });
    for (let i = 0; i < 45 && !(await button.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
    await expect(button).toBeFocused();
    await page.keyboard.press("Enter");
  };
  await expect(page.getByRole("button", { name: "Previous month" })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Available", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: `${formatDay(today(), "en")}: Not specified` }).focus();
  await page.keyboard.press("Space");
  await expect(cell(today(), "Not specified")).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Next month" }).focus();
  await page.keyboard.press("Enter");
  await cell(a, "Not specified").focus();
  expect(await cell(a, "Not specified").evaluate((e) => getComputedStyle(e).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Space");
  await expect(page.getByText("Dates selected: 3")).toBeVisible();
  await press("Available");
  await expect(cell(a, "Available")).toBeVisible();
  await expect(cell(b, "Available")).toBeVisible();
  await expect(page.getByText("Dates selected: 0")).toBeVisible();
  await cell(a, "Available").focus();
  await page.keyboard.press("Enter");
  await press("Booked");
  await expect(cell(a, "Booked")).toBeVisible();
  await cell(b, "Available").focus();
  await page.keyboard.press("Enter");
  await press("Clear mark");
  await expect(cell(b, "Not specified")).toBeVisible();
  const rows = await db.select().from(calendarDays).where(eq(calendarDays.userId, user.id)).orderBy(calendarDays.day);
  expect(rows.map((r) => [r.day, r.status])).toEqual([[today(), "available"], [a, "booked"]]);
});

test("calendar: a keyboard user can see whether the focused date is chosen", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/calendar");
  const cell = page.getByRole("button", { name: `${formatDay(today(), "en")}:` });
  // A one-pixel shift of the same ring does not count as a visible difference, so the offset is left out.
  const look = () => cell.evaluate((e) => {
    const { outlineColor, outlineWidth, outlineStyle, backgroundColor, borderTopColor, borderTopWidth, boxShadow, color } = getComputedStyle(e);
    return { outlineColor, outlineWidth, outlineStyle, backgroundColor, borderTopColor, borderTopWidth, boxShadow, color, text: e.textContent };
  });
  await page.getByRole("button", { name: "Next month" }).focus();
  while (!(await cell.evaluate((e) => e === document.activeElement))) await page.keyboard.press("Tab");
  await expect(cell).toHaveAttribute("aria-pressed", "false");
  const focused = await look();
  await page.keyboard.press("Space");
  await expect(cell).toHaveAttribute("aria-pressed", "true");
  expect(await look()).not.toEqual(focused);
});

test("calendar: runs for one year, blocks dates outside it, and lines up with weekdays", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/calendar");
  const yesterday = new Date(Date.parse(today()) - 86_400_000).toISOString().slice(0, 10);
  if (yesterday.slice(0, 7) === today().slice(0, 7)) {
    await expect(page.getByRole("button", { name: `${formatDay(yesterday, "en")}:` })).toBeDisabled();
  }
  for (let i = 0; i <= 12; i++) {
    const [year, month] = today().split("-").map(Number);
    const first = new Date(Date.UTC(year, month - 1 + i, 1));
    await expect(page.getByRole("heading", { level: 2 })).toHaveText(`${MONTHS.en[first.getUTCMonth()]} ${first.getUTCFullYear()}`);
    const [cell, weekday] = [await page.locator(".day").first().boundingBox(), await page.locator("main span.text-sm[aria-hidden]").nth(first.getUTCDay()).boundingBox()];
    expect(Math.abs(cell!.x - weekday!.x)).toBeLessThan(cell!.width / 2);
    const length = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
    await expect(page.locator(".day")).toHaveCount(length);
    if (i < 12) await page.getByRole("button", { name: "Next month" }).click();
  }
  await expect(page.getByRole("button", { name: "Next month" })).toBeDisabled();
  await expect(page.getByRole("button", { name: `${formatDay(lastDay(), "en")}:` })).toBeEnabled();
  const after = new Date(Date.parse(lastDay()) + 86_400_000).toISOString().slice(0, 10);
  if (after.slice(0, 7) === lastDay().slice(0, 7)) await expect(page.getByRole("button", { name: `${formatDay(after, "en")}:` })).toBeDisabled();
});

test("calendar: a dropped connection keeps the chosen dates", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/calendar");
  await page.getByRole("button", { name: `${formatDay(today(), "en")}:` }).click();
  await page.route("**/calendar", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: "Booked", exact: true }).click();
  await expect(page.getByText("Something went wrong. Please try again.")).toBeVisible();
  await expect(page.getByText("Dates selected: 1")).toBeVisible();
  await page.unroute("**/calendar");
  await page.getByRole("button", { name: "Booked", exact: true }).click();
  await expect(page.getByRole("button", { name: `${formatDay(today(), "en")}: Booked` })).toBeVisible();
});

test("search by work, city, date and equipment, then open the member and contact them", async ({ page, context }) => {
  const day = nextMonth(15);
  const asha = await seedUser({
    fullName: "Asha Patel", categoryIds: [1, 4], statusReason: "private-reason",
    profile: { cityId: 2, area: "Station Road", email: "asha@example.com", experienceYears: 12, bio: "Weddings\nand portraits",
      instagram: "https://www.instagram.com/asha", facebook: "https://www.facebook.com/asha", software: ["Lightroom"] },
  });
  await seedEquipment(asha.id, "Sony A7 IV");
  await mark(asha.id, day, "available");
  const booked = await seedUser({ fullName: "Bhavin Shah", profile: { cityId: 2 } });
  await seedEquipment(booked.id, "Sony A7 III");
  await mark(booked.id, day, "booked");
  await seedUser({ fullName: "Chirag Dave" });
  await signInAs(context, { fullName: "Viewer", categoryIds: [2] });

  await page.goto("/home");
  await page.getByRole("main").getByRole("link", { name: "Find members" }).click();
  await expect(page.getByText("Members found: 4")).toBeVisible();
  const source = await (await context.request.get("/members")).text();
  for (const secret of [asha.mobile, booked.mobile, "asha@example.com", "instagram.com", "private-reason", "argon2"]) {
    expect(source).not.toContain(secret);
  }
  await page.getByLabel("Type of work").selectOption({ label: "Photographer" });
  await page.getByLabel("City").selectOption({ label: "Amreli" });
  await page.getByLabel("Equipment").fill("sony a7");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("Members found: 2")).toBeVisible();
  await page.getByLabel("Date").fill(day);
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("Members found: 1")).toBeVisible();
  await expect(page.getByText("Bhavin Shah")).toHaveCount(0);
  await expect(page.getByLabel("City").locator("option:checked")).toHaveText("Amreli");
  await page.getByRole("link", { name: /Asha Patel/ }).click();

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Asha Patel");
  await expect(page.getByRole("link", { name: /^Call/ })).toHaveAttribute("href", `tel:+91${asha.mobile}`);
  await expect(page.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", `https://wa.me/91${asha.mobile}`);
  await expect(page.getByRole("link", { name: "asha@example.com" })).toHaveAttribute("href", "mailto:asha@example.com");
  await expect(page.getByRole("link", { name: "Instagram" })).toHaveAttribute("href", "https://www.instagram.com/asha");
  await expect(page.getByRole("link", { name: "Facebook" })).toHaveAttribute("rel", /noopener/);
  for (const text of ["Photographer, Editor", "Station Road, Amreli", "12 years of experience", "Sony A7 IV", "Lightroom", "and portraits"]) {
    await expect(page.getByText(text)).toBeVisible();
  }
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("img", { name: `${formatDay(day, "en")}: Available` })).toBeVisible();
  await expect(page.getByRole("button", { name: "Booked" })).toHaveCount(0);
  const profile = await (await context.request.get(`/members/${asha.id}`)).text();
  for (const secret of ["private-reason", "argon2", "passwordHash", "statusReason", "consentAt"]) expect(profile).not.toContain(secret);
  await context.request.get("/members");
});

test("search: bad dates give an error and no results; odd input is harmless", async ({ page, context }) => {
  await signInAs(context);
  const past = new Date(Date.parse(today()) - 86_400_000).toISOString().slice(0, 10);
  for (const date of ["2027-02-30", past, "2099-01-01", "abc"]) {
    await page.goto(`/members?date=${date}`);
    await expect(page.getByText("Choose dates from today up to one year ahead.")).toBeVisible();
    await expect(page.getByText("Members found")).toHaveCount(0);
    await expect(page.getByRole("link", { name: /Test Member/ })).toHaveCount(0);
  }
  for (const odd of ["page=-1", "page=abc", "page=99999999999", "category=abc", "city=-1", "city=99999999999", "name=%00%25", "name=a&name=b", "equipment=%5C"]) {
    expect([odd, (await page.goto(`/members?${odd}`))!.status()]).toEqual([odd, 200]);
  }
  await page.goto("/members?name=nobody");
  await expect(page.getByText("No members match this search.")).toBeVisible();
});

test("search keeps every filter while paging", async ({ page, context }) => {
  const day = nextMonth(15);
  for (let i = 0; i < 21; i++) {
    const user = await seedUser({ fullName: `Person ${String(i).padStart(2, "0")}`, profile: { cityId: 2 } });
    await seedEquipment(user.id, "Sony A7");
    if (i === 20) await mark(user.id, day, "available");
  }
  await signInAs(context);
  await page.goto(`/members?category=1&city=2&date=${day}&equipment=sony+a7&name=person`);
  await expect(page.locator("main li").first()).toContainText("Person 20");
  await expect(page.locator("main li")).toHaveCount(20);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByText("Page 2 / 2")).toBeVisible();
  const url = new URL(page.url());
  expect(Object.fromEntries(url.searchParams)).toEqual({ category: "1", city: "2", date: day, equipment: "sony a7", name: "person", page: "2" });
  await expect(page.locator("main li")).toHaveCount(1);
});

for (const status of ["pending", "rejected"] as const) {
  test(`a ${status} member sees no other members`, async ({ page, context }) => {
    const target = await seedUser({ fullName: "Private Person" });
    await signInAs(context, { status });
    const list = await page.goto("/members?name=Private");
    await expect(page.getByText("You can search once an admin has approved your account.")).toBeVisible();
    expect(await list!.text()).not.toContain("Private Person");
    expect((await page.goto(`/members/${target.id}`))!.status()).toBe(404);
    await page.goto("/home");
    await expect(page.getByRole("link", { name: "Find members" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Add your camera and other equipment" })).toHaveAttribute("href", "/equipment");
    await expect(page.getByRole("link", { name: "Mark your available and booked dates" })).toHaveAttribute("href", "/calendar");
  });
}

test("a suspended member disappears at once, and unlisted people are not found", async ({ page, context }) => {
  const target = await seedUser({ fullName: "Asha Patel" });
  const unlisted = [await seedUser({ status: "pending" }), await seedUser({ role: "admin", categoryIds: [] })];
  await signInAs(context);
  expect((await page.goto(`/members/${target.id}`))!.status()).toBe(200);
  await db.update(users).set({ status: "suspended" }).where(eq(users.id, target.id));
  for (const id of [target.id, ...unlisted.map((u) => u.id), "not-an-id", crypto.randomUUID()]) {
    expect((await page.goto(`/members/${id}`))!.status()).toBe(404);
  }
  await page.goto("/members");
  await expect(page.getByText("Asha Patel")).toHaveCount(0);
});

for (const [period, key, used] of [["hour", "view:hour", 59], ["day", "view:day", 149]] as const) {
  test(`member pages have a limit per ${period}, logged once, except for admins and the own page`, async ({ context }) => {
    const target = await seedUser();
    const open = async (id: string) => (await context.request.get(`/members/${id}`)).text();
    const user = await signInAs(context);
    await db.execute(`insert into rate_limits values ('${key}:${user.id}', ${used}, now() + interval '10 minutes')`);
    expect(await open(target.id)).toContain(`tel:+91${target.mobile}`);
    for (let i = 0; i < 3; i++) {
      const blocked = await open(target.id);
      expect(blocked).toContain("Too many attempts.");
      expect(blocked).not.toContain(target.mobile);
    }
    const log = async () => (await snapshot()).audit.map((a) => [a.action, a.actorId]);
    expect(await log()).toEqual([["view_limit_reached", user.id]]);
    expect(await open(user.id)).toContain(`tel:+91${user.mobile}`);
    const admin = await signInAs(context, { role: "admin" });
    await db.execute(`insert into rate_limits values ('${key}:${admin.id}', 500, now() + interval '10 minutes')`);
    expect(await open(target.id)).toContain(`tel:+91${target.mobile}`);
    expect(await log()).toHaveLength(1);
  });
}

test("120 searches in 15 minutes, and at most 10 words for equipment", async ({ page, context }) => {
  const user = await signInAs(context, { fullName: "Findable Person" });
  await seedEquipment(user.id, "Sony A7");
  await page.goto("/members?equipment=a+b+c+d+e+f+g+h+i+j+k");
  await expect(page.getByText("Use at most 10 words.")).toBeVisible();
  await expect(page.getByText("Findable Person")).toHaveCount(0);
  await page.goto("/members?equipment=sony");
  await expect(page.getByText("Findable Person")).toBeVisible();
  await db.execute(`update rate_limits set count = 120 where key = 'search:${user.id}'`);
  await page.reload();
  await expect(page.getByText("Too many attempts.")).toBeVisible();
  await expect(page.getByText("Findable Person")).toHaveCount(0);
});
