import type { Locator, Page } from "@playwright/test";
import { calendarDays, rateLimits, users } from "../src/db/schema";
import { formatDay, lastDay, today, WEEKDAYS_LONG } from "../src/lib/calendar";
import { db, dayFromNow, expect, seedBooking, seedPost, seedUser, signInAs, test } from "./fixtures";

const longDay = (day: string, lang: "en" | "gu" = "en") =>
  `${WEEKDAYS_LONG[lang][new Date(`${day}T00:00:00Z`).getUTCDay()]}, ${formatDay(day, lang)}`;

/** The next date from tomorrow that falls on this weekday, 0 being Sunday. */
const nextOn = (weekday: number) =>
  [1, 2, 3, 4, 5, 6, 7].map(dayFromNow).find((day) => new Date(`${day}T00:00:00Z`).getUTCDay() === weekday)!;

test("a requirement shows its date once to screen readers, with the right weekday, in both languages", async ({ page, context, baseURL }) => {
  const poster = await seedUser();
  await signInAs(context);
  const [sunday, monday] = [nextOn(0), nextOn(1)];
  const posts = [await seedPost(poster.id, { day: sunday }), await seedPost(poster.id, { day: monday })];
  for (const lang of ["en", "gu"] as const) {
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    for (const [i, day] of [sunday, monday].entries()) {
      for (const path of ["/requirements", `/requirements/${posts[i].id}`]) {
        await page.goto(path);
        const leaf = page.locator(".leaf").filter({ hasText: longDay(day, lang) });
        await expect(leaf).toHaveCount(1);
        expect(await leaf.evaluate((e) => [...e.children].filter((c) => !c.ariaHidden).map((c) => c.textContent))).toEqual([longDay(day, lang)]);
        await expect(leaf.locator(".leaf-number")).toHaveText(String(Number(day.slice(8))));
        expect(await leaf.getAttribute("data-sunday")).toBe(day === sunday ? "true" : null);
      }
    }
  }
});

test("logging in and registering show no calendar, and the form is centred, at every width and in both languages", async ({ page, context, baseURL }) => {
  for (const lang of ["en", "gu"]) {
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    for (const width of [320, 768, 1024, 1280, 1920]) {
      await page.setViewportSize({ width, height: 800 });
      for (const path of ["/login", "/register"]) {
        await page.goto(path);
        await expect(page.locator(".leaf, .leaf-torn")).toHaveCount(0);
        const panel = (await page.locator("main .panel").first().boundingBox())!;
        const visible = await page.evaluate(() => document.documentElement.clientWidth);
        expect([lang, width, path, Math.abs(panel.x - (visible - panel.x - panel.width)) <= 1]).toEqual([lang, width, path, true]);
      }
    }
  }
});

test("the first page has its text, two buttons and the steps, without a calendar or sideways scrolling", async ({ page, context, baseURL }) => {
  const text = {
    en: ["Find the right crew for every shoot", "How it works", "Register", "Log in"],
    gu: ["દરેક શૂટ માટે યોગ્ય ટીમ શોધો", "પોર્ટલ કેવી રીતે વાપરશો", "રજિસ્ટર કરો", "લૉગ ઇન"],
  };
  for (const lang of ["en", "gu"] as const) {
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    for (const width of [320, 360, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      const [title, steps, register, login] = text[lang];
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      await expect(page.getByRole("heading", { name: steps })).toBeVisible();
      await expect(page.locator("main ol li")).toHaveCount(3);
      await expect(page.getByRole("main").getByRole("link", { name: register })).toHaveAttribute("href", "/register");
      await expect(page.getByRole("main").getByRole("link", { name: login })).toHaveAttribute("href", "/login");
      await expect(page.getByRole("main").getByRole("link")).toHaveCount(2);
      await expect(page.locator(".leaf, .leaf-torn, .leaf-hung")).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
  }
});

test("home: search by date finds who is free that day", async ({ page, context }) => {
  const day = dayFromNow(5);
  const [free, booked] = [await seedUser({ fullName: "Free Person" }), await seedUser({ fullName: "Booked Person" })];
  await db.insert(calendarDays).values([
    { userId: free.id, day, status: "available" }, { userId: booked.id, day, status: "booked" },
  ]);
  await signInAs(context);
  await page.goto("/home");
  const date = page.getByLabel("Date");
  await expect(date).toHaveValue(today());
  await expect(date).toHaveAttribute("min", today());
  await expect(date).toHaveAttribute("max", lastDay());
  await date.fill(day);
  await page.getByRole("main").getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL(`/members?date=${day}`);
  await expect(page.getByLabel("Date")).toHaveValue(day);
  await expect(page.getByRole("link", { name: /Free Person/ })).toContainText("Available");
  await expect(page.getByRole("link", { name: /Booked Person/ })).toHaveCount(0);

  await page.goto("/home");
  await page.getByLabel("Date").fill("");
  await page.getByRole("main").getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL("/members?date=");
  await expect(page.getByRole("link", { name: /Booked Person/ })).toBeVisible();

  await page.goto("/home");
  await page.getByLabel("Date").fill(dayFromNow(-1));
  await page.getByRole("main").getByRole("button", { name: "Search" }).click();
  await expect(page).toHaveURL("/home");
});

test("home: only approved members get the date search; the progress counts what is done", async ({ page, context }) => {
  const progress = page.locator("section", { hasText: /\d \/ \d/ }).getByText(/^\d \/ \d$/);
  for (const status of ["pending", "rejected"] as const) {
    await signInAs(context, { status });
    await page.goto("/home");
    await expect(page.getByLabel("Date")).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("link", { name: "Find members" })).toHaveCount(0);
  }
  const user = await signInAs(context);
  await page.goto("/home");
  const [done, total] = (await progress.innerText()).split(" / ").map(Number);
  await expect(page.getByRole("main").getByRole("listitem")).toHaveCount(total - done);
  await db.insert(calendarDays).values({ userId: user.id, day: today(), status: "available" });
  await page.reload();
  await expect(progress).toHaveText(`${done + 1} / ${total}`);
});

test("previous and next appear only where there is another page", async ({ page, context }) => {
  await signInAs(context, { role: "admin" });
  const poster = await seedUser();
  const pager = page.getByRole("navigation").filter({ hasText: /Page \d/ });
  const lists = ["/admin", "/members", "/requirements"];
  for (const path of lists) {
    await page.goto(path);
    await expect(pager).toHaveCount(0);
  }
  for (let i = 0; i < 45; i++) await seedUser({ fullName: `Person ${i}` });
  for (let i = 0; i < 45; i++) await seedPost(poster.id);
  for (const path of lists) {
    await page.goto(path);
    const pages = Number(/\/ (\d+)/.exec(await pager.innerText())![1]);
    expect(pages).toBeGreaterThan(1);
    for (let n = 1; n <= pages; n++) {
      await expect(pager).toContainText(`Page ${n} / ${pages}`);
      await expect(pager.getByRole("link", { name: "Previous" })).toHaveCount(n > 1 ? 1 : 0);
      await expect(pager.getByRole("link", { name: "Next" })).toHaveCount(n < pages ? 1 : 0);
      if (n < pages) await pager.getByRole("link", { name: "Next" }).click();
    }
    await pager.getByRole("link", { name: "Previous" }).click();
    await expect(pager).toContainText(`Page ${pages - 1} / ${pages}`);
  }
});

test("search fields stay inside their columns on phones", async ({ page, context, baseURL }) => {
  await signInAs(context);
  const outside: string[] = [];
  for (const lang of ["en", "gu"]) {
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    for (const path of ["/members", "/members?date=bad", "/requirements", "/home"]) {
      await page.goto(path);
      for (const width of [320, 359, 360, 375, 390, 412, 640]) {
        await page.setViewportSize({ width, height: 640 });
        outside.push(...await page.locator("main label .input").evaluateAll((fields, where) => fields
          .filter((e) => e.getBoundingClientRect().right > e.closest("label")!.getBoundingClientRect().right + 0.5)
          .map((e) => `${where}: ${e.getAttribute("name")}`), `${lang} ${path} ${width}`));
      }
    }
  }
  expect(outside).toEqual([]);
});

const covered = (page: Page) => page.evaluate(() => {
  const e = document.activeElement!;
  const { left, top, width, height } = e.getBoundingClientRect();
  // The middle and both ends, a little inside the rounded corners.
  return [0.15, 0.5, 0.85].some((part) => !e.contains(document.elementFromPoint(left + width / 2, top + height * part)))
    ? `${e.getAttribute("aria-label") ?? e.textContent}` : null;
});

async function chooseFirstDay(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto("/calendar");
  const main = page.getByRole("main");
  await main.locator("button.btn").nth(1).click();
  const days = main.locator("button.day");
  await days.first().click();
  await expect(days.first()).toHaveAttribute("aria-pressed", "true");
  const available = main.locator("button.btn").nth(2);
  return { days, available, actions: available.locator("xpath=../..") };
}

/** Goes through the month forwards and back with Tab and returns the focused dates that something covers. */
async function hiddenDates(page: Page, days: Locator) {
  const count = await days.count();
  const hidden: (string | null)[] = [];
  await page.evaluate(() => window.scrollTo(0, 0));
  await days.first().focus();
  for (const key of ["Tab", "Shift+Tab"]) {
    for (let i = 1; i < count; i++) {
      await page.keyboard.press(key);
      hidden.push(await covered(page));
    }
  }
  return hidden.filter(Boolean);
}

for (const lang of ["en", "gu"]) {
  for (const [width, height] of [[320, 568], [360, 640], [390, 844], [768, 1024]]) {
    test.describe(`calendar at ${width}x${height} in ${lang}`, () => {
      test.beforeEach(async ({ context, baseURL }) => {
        await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
        await signInAs(context);
      });

      test("the buttons stay in view above the tabs, and the last date can be tapped", async ({ page }) => {
        const { days, available, actions } = await chooseFirstDay(page, width, height);
        const tabs = (await page.locator("nav.fixed").boundingBox())!;
        await page.evaluate(() => window.scrollTo(0, 0));
        const { y, height: tall } = (await actions.boundingBox())!;
        expect(y + tall).toBeLessThanOrEqual(tabs.y);
        await expect(actions).toBeInViewport({ ratio: 1 });
        await days.last().click();
        await expect(days.last()).toHaveAttribute("aria-pressed", "true");
        await page.evaluate(() => window.scrollTo(0, 0));
        await available.click();
        await expect(days.first()).toHaveAttribute("data-status", "available");
        await expect(days.last()).toHaveAttribute("data-status", "available");
      });

      test("a date reached with the keyboard is never behind the buttons", async ({ page }) => {
        const { days } = await chooseFirstDay(page, width, height);
        expect(await hiddenDates(page, days)).toEqual([]);
      });

      for (const [problem, text] of Object.entries({
        "too many attempts": /^(Too many attempts|ઘણા બધા પ્રયત્નો)/,
        // The longest message the calendar can show.
        "a confirmed booking": /^(One of these dates has a confirmed booking|આમાંથી એક તારીખે કન્ફર્મ બુકિંગ)/,
      })) test(`also with the message about ${problem} in the box, and the buttons keep their shape`, async ({ page }) => {
        const [user] = await db.select().from(users);
        if (problem === "a confirmed booking") {
          const [year, month] = today().split("-").map(Number);
          const day = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
          await seedBooking(await seedPost((await seedUser()).id, { day }), user.id, "confirmed");
        } else {
          await db.insert(rateLimits).values({ key: `work:${user.id}`, count: 120, resetAt: new Date(Date.now() + 600_000) });
        }
        const { days, available, actions } = await chooseFirstDay(page, width, height);
        await available.click();
        await expect(actions.getByRole("status")).toHaveText(text);
        await expect(days.first()).toHaveAttribute("aria-pressed", "true");
        const outer = (await actions.boundingBox())!;
        expect(outer.y + outer.height).toBeLessThanOrEqual((await page.locator("nav.fixed").boundingBox())!.y);
        const clipped = await actions.locator("button").evaluateAll((buttons) => buttons.filter((e) => {
          const [button, box] = [e.getBoundingClientRect(), e.parentElement!.getBoundingClientRect()];
          return e.scrollWidth > e.clientWidth || button.right > box.right + 0.5 || button.height < 44;
        }).map((e) => e.textContent));
        expect(clipped).toEqual([]);
        expect(await hiddenDates(page, days)).toEqual([]);
      });
    });
  }
}
