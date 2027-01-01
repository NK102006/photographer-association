import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { requirements, users } from "../src/db/schema";
import { dayFromNow, db, expect, seedBooking, seedPost, seedUser, signInAs, test } from "./fixtures";

const LARGE = { width: 1280, height: 800 };
const SMALL = { width: 360, height: 640 };
const cards = (page: Page) => page.locator("main li");
const areas = async (page: Page) => (await cards(page).allInnerTexts()).map((text) => /Area \w+/.exec(text)?.[0]);

test("the old combined page leads to My posts, also for people who may not see it", async ({ page, context }) => {
  const old = async () => {
    const response = await context.request.get("/requirements/mine", { maxRedirects: 0 });
    return [response.status(), response.headers().location];
  };
  expect(await old()).toEqual([307, "/requirements/posts"]);
  await page.goto("/requirements/mine");
  await expect(page).toHaveURL("/login");
  const user = await signInAs(context);
  await seedPost(user.id, { area: "Area Own" });
  expect((await page.goto("/requirements/mine"))!.status()).toBe(200);
  await expect(page).toHaveURL("/requirements/posts");
  await expect(cards(page)).toContainText("Area Own");
  await signInAs(context, { status: "pending" });
  expect((await page.goto("/requirements/mine"))!.status()).toBe(404);
  await signInAs(context, { mustChangePassword: true });
  await page.goto("/requirements/mine");
  await expect(page).toHaveURL("/change-password");
});

for (const role of ["member", "admin"] as const) {
  test(`${role}: My posts holds only own posts and My jobs only own bookings`, async ({ page, context }) => {
    const [poster, other] = [await seedUser({ fullName: "Poster Patel" }), await seedUser({ fullName: "Other Oza" })];
    const user = await signInAs(context, { role, fullName: "Viewer Vyas" });
    const own = await seedPost(user.id, { area: "Area Own", peopleNeeded: 3 });
    await seedBooking(own, other.id, "confirmed");
    await seedBooking(own, poster.id, "interested");
    const job = await seedPost(poster.id, { area: "Area Job", peopleNeeded: 2 });
    await seedBooking(job, user.id, "interested");
    const foreign = await seedPost(poster.id, { area: "Area Foreign" });
    await seedBooking(foreign, other.id, "interested");
    await seedPost(poster.id, { area: "Area Nobody" });

    await page.goto("/requirements/posts");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("My posts");
    expect(await areas(page)).toEqual(["Area Own"]);
    await expect(cards(page)).toContainText("Booking confirmed: 1 / 3");
    await expect(cards(page).getByText("Open", { exact: true })).toBeVisible();
    await expect(page.locator("main").getByRole("link", { name: "Post a requirement" })).toHaveAttribute("href", "/requirements/new");

    await page.goto("/requirements/jobs");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("My jobs");
    expect(await areas(page)).toEqual(["Area Job"]);
    await expect(cards(page)).toContainText("You are interested. Waiting for the decision.");
    await expect(page.locator("main").getByRole("link", { name: "Work requirements" })).toHaveAttribute("href", "/requirements");

    // Neither the page source nor the data for the browser holds other people's posts or any number.
    for (const path of ["/requirements/posts", "/requirements/jobs"]) for (const headers of [undefined, { RSC: "1" }]) {
      const text = await (await context.request.get(path, { headers })).text();
      for (const secret of ["Area Foreign", "Area Nobody", "Other Oza", poster.mobile, other.mobile]) expect([path, text.includes(secret)]).toEqual([path, false]);
    }
  });
}

test("My posts: every state, newest day first", async ({ page, context }) => {
  const member = await seedUser();
  const user = await signInAs(context);
  await seedPost(user.id, { area: "Area Past", day: dayFromNow(-2) });
  await seedPost(user.id, { area: "Area Today", day: dayFromNow(0) });
  await seedPost(user.id, { area: "Area Cancelled", day: dayFromNow(4), status: "cancelled" });
  await seedPost(user.id, { area: "Area Removed", day: dayFromNow(6), status: "removed" });
  await seedBooking(await seedPost(user.id, { area: "Area Filled", day: dayFromNow(5) }), member.id, "confirmed");
  await page.goto("/requirements/posts");
  expect(await areas(page)).toEqual(["Area Removed", "Area Filled", "Area Cancelled", "Area Today", "Area Past"]);
  expect(await cards(page).locator(".tag").allInnerTexts()).toEqual(["Removed by an admin", "Filled", "Cancelled", "Open", "Past"]);
  await expect(cards(page).nth(1)).toContainText("Booking confirmed: 1 / 1");
});

test("My jobs: every booking status, and the post's state only when it is not open", async ({ page, context }) => {
  const [poster, gone] = [await seedUser(), await seedUser()];
  const user = await signInAs(context);
  const make = async (area: string, day: number, status: Parameters<typeof seedBooking>[2], post: Partial<typeof requirements.$inferInsert> = {}, by = poster) =>
    seedBooking(await seedPost(by.id, { area: `Area ${area}`, day: dayFromNow(day), peopleNeeded: 2, ...post }), user.id, status);
  await make("A", 20, "interested");
  await make("B", 19, "selected");
  await make("C", 18, "confirmed");
  await make("D", 17, "declined");
  await make("E", 16, "not_selected");
  await make("F", 15, "cancelled", { status: "cancelled" });
  await make("G", 14, "confirmed", { peopleNeeded: 1 });
  await make("H", 13, "interested", { status: "removed" });
  await make("I", 12, "interested", {}, gone);
  await make("J", -1, "confirmed");
  await db.update(users).set({ status: "suspended" }).where(eq(users.id, gone.id));
  await page.goto("/requirements/jobs");
  const shown = await cards(page).evaluateAll((all) => all.map((li) => [
    /Area \w/.exec(li.textContent!)![0].slice(-1), li.querySelector("a > span:last-child > strong:not(:first-child)")!.textContent, li.querySelector(".tag")?.textContent ?? "",
  ]));
  const confirmed = "Your booking is confirmed";
  const interested = "You are interested. Waiting for the decision.";
  expect(shown).toEqual([
    ["A", interested, ""], ["B", "You have been selected. Please reply.", ""], ["C", confirmed, ""], ["D", "You said no", ""],
    ["E", "Not selected this time", ""], ["F", "Booking or post cancelled", "Cancelled"], ["G", confirmed, "Filled"],
    ["H", interested, "Removed by an admin"], ["I", interested, "Not active"], ["J", confirmed, "Past"],
  ]);
  // Every job can be opened, whatever happened to the post.
  for (const href of await cards(page).getByRole("link").evaluateAll((all) => all.map((a) => a.getAttribute("href")!))) {
    expect((await page.goto(href))!.status()).toBe(200);
  }
});

test("each page has its own empty message, in both languages", async ({ page, context, baseURL }) => {
  await signInAs(context);
  const texts = {
    en: [["My posts", "You have not posted anything yet."], ["My jobs", "No jobs yet. Offer yourself for a requirement to start."]],
    gu: [["મારી પોસ્ટ", "તમે હજી કોઈ પોસ્ટ મૂકી નથી."], ["મારા કામ", "હજી કોઈ કામ નથી. કોઈ જરૂરિયાત માટે રસ બતાવો."]],
  };
  for (const [lang, both] of Object.entries(texts)) {
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    for (const [i, path] of ["/requirements/posts", "/requirements/jobs"].entries()) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(both[i][0]);
      await expect(page.locator("main .panel")).toHaveText(both[i][1]);
      await expect(cards(page)).toHaveCount(0);
      await expect(page.getByRole("navigation").locator("[aria-current]").first()).toHaveText(both[i][0]);
    }
  }
});

test("at most 100 posts and jobs, the newest days", async ({ page, context }) => {
  const poster = await seedUser();
  const user = await signInAs(context);
  for (const id of [user.id, poster.id]) {
    await db.insert(requirements).values(Array.from({ length: 101 }, (_, i) => (
      { posterId: id, day: dayFromNow(i + 1), categoryId: 1, cityId: 1, peopleNeeded: 2, area: `Area ${i + 1}`, createdAt: new Date() })));
  }
  for (const post of await db.select().from(requirements).where(eq(requirements.posterId, poster.id))) await seedBooking(post, user.id, "interested");
  for (const path of ["/requirements/posts", "/requirements/jobs"]) {
    await page.goto(path);
    const list = await areas(page);
    expect([path, list.length, list[0], list[99]]).toEqual([path, 100, "Area 101", "Area 2"]);
  }
});

test("the buttons on Work requirements show only where there is no sidebar", async ({ page, context }) => {
  await signInAs(context);
  const main = page.locator("main");
  for (const [width, visible] of [[320, true], [1023, true], [1024, false], [1280, false]] as const) {
    await page.setViewportSize({ width, height: 700 });
    await page.goto("/requirements");
    for (const name of ["My posts", "My jobs"]) await expect(main.getByRole("link", { name, exact: true })).toBeVisible({ visible });
    await expect(main.getByRole("link", { name: "Post a requirement" })).toBeVisible();
  }
  for (const [name, href] of [["My posts", "/requirements/posts"], ["My jobs", "/requirements/jobs"]]) {
    await page.setViewportSize(SMALL);
    await page.goto("/requirements");
    await main.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(href);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(name);
  }
});

test("both lists are up to date when reached by links after a change", async ({ page, context }) => {
  const user = await signInAs(context);
  const own = await seedPost(user.id, { area: "Area Own" });
  const job = await seedPost((await seedUser()).id, { area: "Area Job" });
  await page.setViewportSize(LARGE);
  const nav = page.getByRole("navigation", { name: "Main pages" });
  await page.goto("/requirements/jobs");
  await expect(cards(page)).toHaveCount(0);
  await nav.getByRole("link", { name: "My posts" }).click();
  await expect(cards(page).getByText("Open", { exact: true })).toBeVisible();
  await cards(page).getByRole("link").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`/requirements/${own.id}`);
  await page.locator("summary", { hasText: "Cancel this post" }).click();
  await page.getByRole("button", { name: "Cancel this post" }).click();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "My posts" }).click();
  await expect(page).toHaveURL("/requirements/posts");
  await expect(cards(page).getByText("Cancelled", { exact: true })).toBeVisible();
  await nav.getByRole("link", { name: "Work requirements" }).click();
  await expect(page).toHaveURL("/requirements");
  await cards(page).getByRole("link").click();
  await expect(page).toHaveURL(`/requirements/${job.id}`);
  await page.getByRole("button", { name: "I'm interested" }).click();
  await expect(page.getByText("You are interested.")).toBeVisible();
  await nav.getByRole("link", { name: "My jobs" }).click();
  await expect(page).toHaveURL("/requirements/jobs");
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText("Area Job");
});
