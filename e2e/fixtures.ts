import { createHash, randomBytes } from "node:crypto";
import { type BrowserContext, expect, type Page, test as base } from "@playwright/test";
import { sessions } from "../src/db/schema";
import { db, resetDb, seedUser } from "../tests/support/db";

export { expect };
export * from "../tests/support/db";

/** Starts every test with an empty database, English text and no browser errors allowed. */
export const test = base.extend<{ english: void; cleanConsole: void }>({
  english: [async ({ context, baseURL }, use) => {
    await resetDb();
    await context.addCookies([{ name: "lang", value: "en", url: baseURL! }]);
    await use();
    await resetDb();
  }, { auto: true }],
  cleanConsole: [async ({ page }, use) => {
    const problems: string[] = [];
    page.on("pageerror", (error) => problems.push(error.message));
    page.on("console", (message) => {
      // The browser logs every failed request itself; tests check those responses directly.
      if (message.type() === "error" && !message.text().startsWith("Failed to load resource")) problems.push(message.text());
    });
    await use();
    expect(problems, "errors in the browser console").toEqual([]);
  }, { auto: true }],
});

/** Gives this browser a valid session without going through the login page. */
export async function signInAs(context: BrowserContext, options: Parameters<typeof seedUser>[0] = {}) {
  const user = await seedUser(options);
  const token = randomBytes(32).toString("base64url");
  await db.insert(sessions).values({
    userId: user.id, tokenHash: createHash("sha256").update(token).digest("hex"),
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  await context.addCookies([{
    name: "__Host-session", value: token, domain: "localhost", path: "/", secure: true, httpOnly: true, sameSite: "Lax",
  }]);
  return user;
}

export async function login(page: Page, mobile: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("WhatsApp number").fill(mobile);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
}
