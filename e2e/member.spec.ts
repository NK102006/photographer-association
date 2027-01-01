import sharp from "sharp";
import { profiles, sessions, users } from "../src/db/schema";
import { db, expect, login, newMobile, PASSWORD, seedUser, signInAs, test } from "./fixtures";

async function fillRegistration(page: import("@playwright/test").Page, mobile: string) {
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Asha Patel");
  await page.getByLabel("WhatsApp number", { exact: true }).fill(mobile);
  await page.getByLabel("City").selectOption({ label: "Surat" });
  await page.getByLabel("Photographer", { exact: true }).check();
  await page.getByLabel("Password", { exact: true }).fill("Tripod-Lens-42");
  await page.getByLabel("Repeat password").fill("Tripod-Lens-42");
  await page.getByLabel(/I agree/).check();
}

test("register, see the pending status, log out and log in again", async ({ page, context }) => {
  const mobile = newMobile();
  await fillRegistration(page, `+91 ${mobile}`);
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page).toHaveURL("/home");
  await expect(page.getByText("Waiting for approval")).toBeVisible();
  const cookie = (await context.cookies()).find((c) => c.name === "__Host-session");
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
  await page.goto("/register");
  await expect(page).toHaveURL("/home");
  await page.getByRole("button", { name: "Log out" }).click();
  await expect(page).toHaveURL("/login");
  expect(await db.select().from(sessions)).toHaveLength(0);
  await page.goBack();
  await page.goto("/home");
  await expect(page).toHaveURL("/login");
  await login(page, mobile, "Tripod-Lens-42");
  await expect(page).toHaveURL("/home");
});

test("an empty registration marks the fields, and typed values stay after an error", async ({ page }) => {
  await page.goto("/register");
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Some details need attention")).toBeVisible();
  await expect(page.getByLabel("Full name")).toBeFocused();
  await expect(page.getByLabel("Full name")).toHaveAttribute("aria-invalid", "true");
  await fillRegistration(page, "12345");
  await page.getByRole("button", { name: "Register" }).click();
  await expect(page.getByText("Enter a valid 10-digit WhatsApp number.")).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("Asha Patel");
  await expect(page.getByLabel("WhatsApp number", { exact: true })).toHaveValue("12345");
  await expect(page.getByLabel("WhatsApp number", { exact: true })).toBeFocused();
  await expect(page.getByLabel("City").locator("option:checked")).toHaveText("Surat");
  await expect(page.getByLabel("Photographer", { exact: true })).toBeChecked();
  await expect(page.getByLabel(/I agree/)).toBeChecked();
});

test("double-clicking Register creates one account", async ({ page }) => {
  await fillRegistration(page, newMobile());
  await page.getByRole("button", { name: "Register" }).dblclick();
  await expect(page).toHaveURL("/home");
  expect(await db.select().from(users)).toHaveLength(1);
});

test("the submit button shows progress while saving", async ({ page }) => {
  await signInAs(page.context());
  await page.goto("/profile");
  await page.getByLabel("Area or locality").fill("Adajan");
  await page.route("**/profile", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Saving…" })).toBeDisabled();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
});

test("a dropped connection shows an error and keeps what was typed", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/profile");
  await page.getByLabel("About your work").fill("A long text about my work");
  await page.route("**/profile", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Something went wrong. Please try again.")).toBeVisible();
  await expect(page.getByLabel("About your work")).toHaveValue("A long text about my work");
  await page.unroute("**/profile");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  expect((await db.select().from(profiles))[0].bio).toBe("A long text about my work");
});

for (const failure of ["dropped connection", "server error"]) {
  test(`registration survives a ${failure} and works on the next try`, async ({ page }) => {
    await fillRegistration(page, newMobile());
    await page.route("**/register", (route) => {
      if (route.request().method() !== "POST") return route.continue();
      return failure === "server error" ? route.fulfill({ status: 500, body: "Internal Server Error" }) : route.abort();
    });
    await page.getByRole("button", { name: "Register" }).click();
    await expect(page.getByText("Something went wrong. Please try again.")).toBeVisible();
    await expect(page.getByLabel("Full name")).toHaveValue("Asha Patel");
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue("Tripod-Lens-42");
    await expect(page.getByLabel("City").locator("option:checked")).toHaveText("Surat");
    await expect(page.getByLabel(/I agree/)).toBeChecked();
    await page.unroute("**/register");
    await page.getByRole("button", { name: "Register" }).click();
    await expect(page).toHaveURL("/home");
    expect(await db.select().from(users)).toHaveLength(1);
  });
}

test("saving after the session ended leads to the login page", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/profile");
  await db.delete(sessions);
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL("/login");
  await signInAs(context);
  await page.goto("/profile");
  await db.delete(sessions);
  const photo = await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } }).png().toBuffer();
  await page.getByLabel("Choose photo").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: photo });
  await expect(page).toHaveURL("/login");
});

test("a photo upload over a dropped connection shows an error", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/profile");
  await page.route("**/profile", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  const photo = await sharp({ create: { width: 20, height: 20, channels: 3, background: "red" } }).png().toBuffer();
  await page.getByLabel("Choose photo").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: photo });
  await expect(page.getByText("Something went wrong. Please try again.")).toBeVisible();
  await expect(page.getByLabel("Full name")).toHaveValue("Test Member");
});

test("logging in before the scripts have loaded still works on a slow connection", async ({ page }) => {
  const user = await seedUser();
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/_next/static/**/*.js*", async (route) => { await held; await route.continue(); });
  await page.goto("/login", { waitUntil: "commit" });
  await page.getByLabel("WhatsApp number").fill(user.mobile);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click({ noWaitAfter: true });
  release();
  await expect(page).toHaveURL("/home");
});

test("login errors do not reveal who is registered or suspended", async ({ page }) => {
  const [member, suspended] = [await seedUser(), await seedUser({ status: "suspended" })];
  const incorrect = page.getByText("The WhatsApp number or password is not correct.");
  for (const mobile of [member.mobile, suspended.mobile, "9000000000"]) {
    await login(page, mobile, "wrong-password");
    await expect(incorrect).toBeVisible();
  }
  await expect(page.getByLabel("WhatsApp number")).toHaveValue("9000000000");
  await login(page, suspended.mobile, PASSWORD);
  await expect(page.getByText("This account is suspended.")).toBeVisible();
  await expect(page).toHaveURL("/login");
});

test("edit the profile: errors keep the text, a valid save lasts", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/profile");
  await page.getByLabel("Instagram").fill("https://evil.example/asha");
  await page.getByLabel("About your work").fill("Weddings\nand portraits");
  await page.getByLabel("Editor", { exact: true }).check();
  await page.getByLabel("Lightroom").check();
  await page.getByLabel("Other software").fill("Capture One, Luminar");
  await page.getByLabel("Years of experience").fill("71");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Enter an Instagram username or profile link.")).toBeVisible();
  await expect(page.getByText("Enter a whole number from 0 to 70.")).toBeVisible();
  await expect(page.getByLabel("About your work")).toHaveValue("Weddings\nand portraits");
  await expect(page.getByLabel("Editor", { exact: true })).toBeChecked();
  await expect(page.getByLabel("Lightroom")).toBeChecked();
  await page.getByLabel("Instagram").fill("@asha.photo");
  await page.getByLabel("Years of experience").fill("12");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved.", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Instagram")).toHaveValue("https://www.instagram.com/asha.photo");
  await expect(page.getByLabel("Other software")).toHaveValue("Capture One, Luminar");
  await expect(page.getByLabel("Years of experience")).toHaveValue("12");
  await expect(page.getByLabel("Editor", { exact: true })).toBeChecked();
});

test("photo: a picture over 4 MB is shrunk and saved, a fake is refused, and it can be removed", async ({ page, context }) => {
  await signInAs(context);
  await page.goto("/profile");
  const input = page.getByLabel("Choose photo");
  await input.setInputFiles({ name: "fake.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a photo") });
  await expect(page.getByText("Use a JPG, PNG or WebP photo")).toBeVisible();
  await input.setInputFiles({ name: "big-fake.jpg", mimeType: "image/jpeg", buffer: Buffer.alloc(5 * 1024 * 1024, 1) });
  await expect(page.getByText("Use a JPG, PNG or WebP photo")).toBeVisible();
  const noise = await sharp({
    create: { width: 2800, height: 2100, channels: 3, background: "#888", noise: { type: "gaussian", mean: 128, sigma: 60 } },
  }).jpeg({ quality: 95 }).toBuffer();
  expect(noise.length).toBeGreaterThan(4 * 1024 * 1024);
  await input.setInputFiles({ name: "big.jpg", mimeType: "image/jpeg", buffer: noise });
  await expect(page.getByText("Photo saved.")).toBeVisible();
  const picture = page.getByRole("img", { name: "Test Member" });
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(480);
  await page.getByRole("button", { name: "Remove photo" }).click();
  await expect(page.getByText("Photo removed.")).toBeVisible();
  await expect(picture).toHaveCount(0);
});

test("a temporary password leads to the password page and nowhere else", async ({ page }) => {
  const user = await seedUser({ mustChangePassword: true });
  await login(page, user.mobile, PASSWORD);
  await expect(page).toHaveURL("/change-password");
  for (const path of ["/home", "/profile", "/admin", "/"]) {
    await page.goto(path);
    await expect(page).toHaveURL("/change-password");
  }
  await page.getByLabel("Current password").fill(PASSWORD);
  await page.getByLabel("New password").fill("Tripod-Lens-42");
  await page.getByLabel("Repeat password").fill("Tripod-Lens-42");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL("/home");
});

test("a rejected member sees the reason", async ({ page, context }) => {
  await signInAs(context, { status: "rejected", statusReason: "Number could not be verified" });
  await page.goto("/home");
  await expect(page.getByText("Not approved", { exact: true })).toBeVisible();
  await expect(page.getByText("Number could not be verified")).toBeVisible();
});

test("text typed by a member is shown as text, never as HTML", async ({ page, context }) => {
  const evil = "<img src=x onerror=alert(1)>";
  await signInAs(context, { fullName: evil, profile: { bio: "</textarea><script>alert(1)</script>" } });
  await page.goto("/home");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(evil);
  await page.goto("/profile");
  await expect(page.getByLabel("About your work")).toHaveValue("</textarea><script>alert(1)</script>");
  expect(await db.select().from(profiles)).toHaveLength(1);
});
