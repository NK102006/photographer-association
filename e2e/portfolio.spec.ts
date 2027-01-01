import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import sharp from "sharp";
import { auditLog, portfolio, users } from "../src/db/schema";
import { callAction, result } from "./direct-call";
import { db, expect, seedUser, signInAs, snapshot, storedFiles, test, UPLOADS } from "./fixtures";

const picture = (width: number, height: number, background = "#a33") => sharp({ create: { width, height, channels: 3, background } });
const file = async (name: string, width = 60, height = 40) => ({ name, mimeType: "image/jpeg", buffer: await picture(width, height).jpeg().toBuffer() });
const bad = { name: "notes.jpg", mimeType: "image/jpeg", buffer: Buffer.from("this is text") };

/** Photos stored directly, for tests that are not about uploading. The newest has the highest number. */
async function seedPhotos(userId: string, count: number, width = 600, height = 400) {
  mkdirSync(UPLOADS, { recursive: true });
  const rows = await db.insert(portfolio).values(Array.from({ length: count }, (_, i) => ({
    userId, kind: "photo" as const, width, height, createdAt: new Date(Date.now() - (count - i) * 1000),
  }))).returning();
  const data = await picture(width, height).webp().toBuffer();
  for (const { id } of rows) for (const size of ["large", "small"]) writeFileSync(path.join(UPLOADS, `${id}-${size}.webp`), data);
  return rows;
}
const seedVideo = async (userId: string, title: string, link = "https://www.youtube.com/watch?v=dQw4w9WgXcQ") =>
  (await db.insert(portfolio).values({ userId, kind: "video", title, link }).returning())[0];
const choose = (page: Page, files: Awaited<ReturnType<typeof file>>[]) => page.locator("input[type=file]").setInputFiles(files);
const loaded = (page: Page, selector: string) => page.locator(selector).evaluateAll((all) => all.every((i) => (i as HTMLImageElement).complete && (i as HTMLImageElement).naturalWidth > 0));

test("several photos at once, one of them bad, then videos, and removing them", async ({ page, context }) => {
  await signInAs(context, { fullName: "Asha Patel" });
  await page.goto("/home");
  await page.getByRole("link", { name: "Add photos or videos of your work" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("My portfolio");
  const outside: string[] = [];
  page.on("request", (request) => { if (!/^(http:\/\/localhost:3100|blob:|data:)/.test(request.url())) outside.push(request.url()); });
  await choose(page, [await file("one.jpg", 3000, 2000), bad, await file("three.jpg", 300, 600)]);
  await expect(page.getByText("Photos saved: 2")).toBeVisible();
  await expect(page.getByText("notes.jpg: Use a JPG, PNG or WebP photo smaller than 4 MB.")).toBeVisible();
  const photos = page.getByRole("button", { name: /^Photo \d \/ 2, Asha Patel$/ });
  await expect(photos).toHaveCount(2);
  await expect.poll(() => loaded(page, "main li img")).toBe(true);
  // The browser shrinks to 2000 px first, so rounding can differ by one pixel.
  expect((await db.select().from(portfolio)).map((p) => [p.width, p.height]).sort()).toEqual([[1600, 1066], [300, 600]]);
  expect(storedFiles()).toHaveLength(4);

  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByLabel("What the video shows")).toBeFocused();
  await page.getByLabel("What the video shows").fill("Wedding highlights");
  await page.getByLabel("Link to the video").fill("https://www.youtube.com/@channel");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByText("Paste the link of one YouTube video or Instagram reel.")).toBeVisible();
  await expect(page.getByLabel("What the video shows")).toHaveValue("Wedding highlights");
  await page.getByLabel("Link to the video").fill("youtu.be/dQw4w9WgXcQ?si=track");
  await page.getByRole("button", { name: "Add", exact: true }).dblclick();
  const link = page.getByRole("link", { name: /Wedding highlights/ });
  await expect(link).toHaveAttribute("href", "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  await expect(link).toHaveAttribute("rel", /noopener/);
  await page.goto("/portfolio");
  await expect(link).toHaveCount(1);

  await page.getByRole("button", { name: "Remove: Photo 1 / 2, Asha Patel" }).click();
  await expect(page.getByRole("button", { name: "Photo 1 / 1, Asha Patel", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove: Wedding highlights" }).click();
  await expect(page.getByText("No videos yet.")).toBeVisible();
  expect(storedFiles()).toHaveLength(2);
  expect(outside).toEqual([]);
});

test("a full portfolio stops the rest, and the button is off when there is no room", async ({ page, context }) => {
  const user = await signInAs(context);
  await seedPhotos(user.id, 19);
  await page.goto("/portfolio");
  await expect(page.getByText("19 / 20")).toBeVisible();
  await choose(page, [await file("a.jpg"), await file("b.jpg"), await file("c.jpg")]);
  await expect(page.getByText("Photos saved: 1")).toBeVisible();
  await expect(page.getByText("b.jpg: You have the most photos allowed.")).toBeVisible();
  await expect(page.getByText("c.jpg")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add photos" })).toBeDisabled();
});

test("a used-up limit stops the rest, and a lost connection names the photo", async ({ page, context }) => {
  const user = await signInAs(context);
  await db.execute(`insert into rate_limits values ('portfolio-photo:${user.id}', 59, now() + interval '10 minutes')`);
  await page.goto("/portfolio");
  await choose(page, [await file("a.jpg"), await file("b.jpg"), await file("c.jpg")]);
  await expect(page.getByText("Photos saved: 1")).toBeVisible();
  await expect(page.getByText("b.jpg: Too many attempts.")).toBeVisible();
  await expect(page.getByText("c.jpg")).toHaveCount(0);
  await db.execute("delete from rate_limits");
  await page.route("**/portfolio", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()), { times: 1 });
  await choose(page, [await file("lost.jpg"), await file("next.jpg")]);
  await expect(page.getByText("lost.jpg: Something went wrong.")).toBeVisible();
  await expect(page.getByText("Photos saved: 1")).toBeVisible();
});

test("other members see it and use the viewer with mouse and keyboard", async ({ page, context }) => {
  const owner = await seedUser({ fullName: "Asha Patel" });
  await seedPhotos(owner.id, 3);
  await seedVideo(owner.id, "Wedding highlights");
  await signInAs(context);
  await page.goto(`/members/${owner.id}`);
  await expect(page.getByRole("heading", { name: "Portfolio" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Remove/ })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /Wedding highlights/ })).toBeVisible();
  const first = page.getByRole("button", { name: "Photo 1 / 3, Asha Patel" });
  await first.focus();
  await page.keyboard.press("Enter");
  const viewer = page.getByRole("dialog");
  const shown = viewer.getByRole("img");
  await expect(shown).toHaveAttribute("alt", "Photo 1 / 3, Asha Patel");
  await expect.poll(() => loaded(page, "dialog img")).toBe(true);
  await page.keyboard.press("ArrowRight");
  await expect(shown).toHaveAttribute("alt", "Photo 2 / 3, Asha Patel");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(shown).toHaveAttribute("alt", "Photo 3 / 3, Asha Patel");
  await viewer.getByRole("button", { name: "Next photo" }).click();
  await expect(shown).toHaveAttribute("alt", "Photo 1 / 3, Asha Patel");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(first).toBeFocused();
  await first.click();
  await viewer.getByRole("button", { name: "Close" }).click();
  await expect(viewer).toBeHidden();
});

test("one photo has no arrows; without items there is no section", async ({ page, context }) => {
  const [one, none] = [await seedUser(), await seedUser()];
  await seedPhotos(one.id, 1);
  await signInAs(context);
  await page.goto(`/members/${one.id}`);
  await page.getByRole("button", { name: "Photo 1 / 1, Test Member" }).click();
  await expect(page.getByRole("dialog").getByRole("button")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByRole("dialog").getByRole("img")).toBeVisible();
  await page.goto(`/members/${none.id}`);
  await expect(page.getByRole("heading", { name: "Portfolio" })).toHaveCount(0);
});

test("a photo address needs an approved viewer and a listed owner, on every request", async ({ context }) => {
  const owner = await seedUser();
  const [{ id }] = await seedPhotos(owner.id, 1);
  const get = async (etag?: string) => context.request.get(`/api/portfolio/${id}?size=large`, { headers: etag ? { "If-None-Match": etag } : {} });
  expect((await get()).status()).toBe(404);
  await signInAs(context, { status: "pending" });
  expect((await get()).status()).toBe(404);
  await signInAs(context);
  const response = await get();
  expect(response.headers()).toMatchObject({ "content-type": "image/webp", "cache-control": "private, no-cache" });
  const { etag } = response.headers();
  expect((await get(etag)).status()).toBe(304);
  await db.update(users).set({ status: "suspended" }).where(eq(users.id, owner.id));
  expect((await get(etag)).status()).toBe(404);
  await context.clearCookies();
  expect((await get(etag)).status()).toBe(404);
});

test("pending and rejected members have no portfolio page, link or to-do", async ({ page, context }) => {
  await page.goto("/portfolio");
  await expect(page).toHaveURL("/login");
  for (const status of ["pending", "rejected"] as const) {
    await signInAs(context, { status });
    expect((await page.goto("/portfolio"))!.status()).toBe(404);
    await page.goto("/home");
    await expect(page.locator('a[href="/portfolio"]')).toHaveCount(0);
  }
});

test("direct calls cannot reach another member's items", async ({ context, baseURL }) => {
  const owner = await seedUser();
  const [photo] = await seedPhotos(owner.id, 1);
  const clip = await seedVideo(owner.id, "x");
  for (const who of ["visitor", "member"]) {
    if (who === "member") await signInAs(context);
    const before = await snapshot();
    for (const { id } of [photo, clip]) {
      expect(result(await callAction(context.request, "removeItemAction", { id, memberId: owner.id }, baseURL!, "/portfolio"))).toBe(who === "visitor" ? "/login" : 200);
      expect(result(await callAction(context.request, "removeMemberItemAction", { id, memberId: owner.id }, baseURL!, `/admin/members/${owner.id}`))).toBe(who === "visitor" ? "/login" : 404);
    }
    expect(await snapshot()).toEqual(before);
  }
  await signInAs(context, { role: "admin" });
  await callAction(context.request, "removeMemberItemAction", { id: photo.id, memberId: owner.id }, baseURL!, `/admin/members/${owner.id}`);
  expect((await db.select().from(portfolio)).map((p) => p.id)).toEqual([clip.id]);
});

test("an admin removes a photo and a video of a member and finds both in the log", async ({ page, context }) => {
  const owner = await seedUser({ fullName: "Asha Patel" });
  await seedPhotos(owner.id, 2);
  await seedVideo(owner.id, "Wedding highlights");
  await signInAs(context, { role: "admin", fullName: "Admin Amin" });
  await page.goto(`/admin/members/${owner.id}`);
  await page.getByRole("button", { name: "Remove: Photo 2 / 2, Asha Patel" }).click();
  await expect(page.getByRole("button", { name: "Photo 1 / 1, Asha Patel", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Remove: Wedding highlights" }).click();
  await expect(page.getByText("Wedding highlights")).toHaveCount(0);
  expect(await db.select().from(auditLog)).toHaveLength(2);
  await page.goto("/admin/log");
  await expect(page.getByText("Admin Amin removed a portfolio photo of Asha Patel")).toBeVisible();
  await expect(page.getByText("Admin Amin removed a portfolio video of Asha Patel")).toBeVisible();
});

for (const lang of ["en", "gu"]) {
  test(`a full portfolio with long titles fits 320 px in ${lang}`, async ({ page, context, baseURL }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width: 320, height: 640 });
    await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
    const owner = await signInAs(context, { fullName: "W".repeat(80) });
    await seedPhotos(owner.id, 6, 300, 900);
    await seedPhotos(owner.id, 6, 1600, 200);
    await seedPhotos(owner.id, 8);
    for (let i = 0; i < 10; i++) await seedVideo(owner.id, "W".repeat(80), `https://www.youtube.com/watch?v=${String(i).padStart(11, "a")}`);
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth);
    for (const url of ["/portfolio", `/members/${owner.id}`]) {
      await page.goto(url);
      expect([url, await fits()]).toEqual([url, 320]);
      await page.screenshot({ path: `test-results/shots/pf-${lang}-${url.split("/")[1]}.png`, fullPage: true });
      const photo = page.locator("main li button.cursor-zoom-in").nth(9);
      await photo.click();
      const box = (await page.getByRole("dialog").getByRole("img").boundingBox())!;
      expect(box.width).toBeLessThanOrEqual(321);
      expect(box.height).toBeLessThanOrEqual(641);
      for (const button of await page.getByRole("dialog").getByRole("button").all()) {
        const b = (await button.boundingBox())!;
        expect(b.x >= 0 && b.x + b.width <= 320 && b.y >= 0 && b.y + b.height <= 640 && b.width >= 44).toBe(true);
      }
      await page.keyboard.press("Escape");
    }
    await signInAs(context, { role: "admin" });
    await page.goto(`/admin/members/${owner.id}`);
    expect(await fits()).toBe(320);
  });
}
