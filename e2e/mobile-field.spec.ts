import type { Locator, Page } from "@playwright/test";
import { expect, seedUser, signInAs, snapshot, test } from "./fixtures";

async function paste(page: Page, field: Locator, text: string) {
  await field.fill("");
  await field.focus();
  await page.evaluate((t) => document.execCommand("insertText", false, t), text);
}

async function check(page: Page, field: Locator) {
  await expect(field.locator("xpath=..")).toContainText("+91");
  await field.fill("");
  await field.pressSequentially("98a7 65-43210123");
  await expect(field).toHaveValue("9876543210");
  for (const text of ["+91 98765 43210", "919876543210", "09876543210", "૯૮૭૬૫૪૩૨૧૦", "98765432109999"]) {
    await paste(page, field, text);
    expect([text, await field.inputValue()]).toEqual([text, "9876543210"]);
  }
}

test("every mobile field holds at most ten digits", async ({ page, context }) => {
  const target = await seedUser();
  await page.goto("/login");
  await check(page, page.getByLabel("WhatsApp number"));
  await page.goto("/register");
  await expect(page.locator("input[type=tel]")).toHaveCount(1);
  await check(page, page.getByLabel("WhatsApp number", { exact: true }));
  await signInAs(context, { role: "admin" });
  await page.goto(`/admin/members/${target.id}`);
  await expect(page.locator("input[type=tel]")).toHaveCount(1);
  await check(page, page.getByLabel("Change WhatsApp number"));
});

test("an 11th digit typed in front or in the middle does not change the number", async ({ page }) => {
  await page.goto("/login");
  const field = page.getByLabel("WhatsApp number");
  for (const position of [0, 5]) {
    await field.fill("9876543210");
    await field.evaluate((e, p) => (e as HTMLInputElement).setSelectionRange(p, p), position);
    await page.keyboard.type("7");
    expect([position, await field.inputValue()]).toEqual([position, "9876543210"]);
  }
});

test("a number pasted over an existing one replaces it in every format", async ({ page }) => {
  await page.goto("/login");
  const field = page.getByLabel("WhatsApp number");
  for (const text of ["9111111111", "+91 91111 11111", "919111111111", "09111111111"]) {
    await field.fill("9876543210");
    await field.selectText();
    await page.evaluate((t) => document.execCommand("insertText", false, t), text);
    expect([text, await field.inputValue()]).toEqual([text, "9111111111"]);
  }
});

test("a number with the country code typed key by key becomes the right number", async ({ page }) => {
  await page.goto("/login");
  const field = page.getByLabel("WhatsApp number");
  for (const typed of ["919876543210", "+919876543210", "09876543210"]) {
    await field.fill("");
    await field.pressSequentially(typed);
    expect([typed, await field.inputValue()]).toEqual([typed, "9876543210"]);
  }
});

test("the profile shows the own number as text only", async ({ page, context }) => {
  const user = await signInAs(context);
  await page.goto("/profile");
  await expect(page.getByText(`WhatsApp number: +91 ${user.mobile}`)).toBeVisible();
  await expect(page.getByText("Ask a KPA admin to change it.")).toBeVisible();
  await expect(page.locator("input[type=tel], [name=mobile], [name=whatsapp]")).toHaveCount(0);
});

test("no page says mobile number", async ({ page, context, baseURL }) => {
  const target = await seedUser();
  const check = async (...paths: string[]) => {
    for (const lang of ["en", "gu"]) {
      await context.addCookies([{ name: "lang", value: lang, url: baseURL! }]);
      for (const path of paths) {
        await page.goto(path);
        expect([lang, path, /mobile|મોબાઇલ|મોબાઈલ/i.test(await page.locator("body").innerText())]).toEqual([lang, path, false]);
      }
    }
  };
  await check("/", "/login", "/register");
  await signInAs(context, { role: "admin" });
  await check("/home", "/profile", "/members", `/members/${target.id}`, "/admin", "/admin/log", `/admin/members/${target.id}`);
});

test("registering a number that is in use shows the reason at the field", async ({ page }) => {
  const taken = await seedUser();
  await page.goto("/register");
  await page.getByLabel("Full name").fill("Second Person");
  await page.getByLabel("WhatsApp number", { exact: true }).fill(`+91 ${taken.mobile}`);
  await page.getByLabel("City").selectOption("1");
  await page.getByRole("checkbox").first().check();
  await page.getByLabel("Password", { exact: true }).fill("Tripod-Lens-42");
  await page.locator('[name="passwordConfirm"]').fill("Tripod-Lens-42");
  await page.locator('[name="consent"]').check();
  await page.locator("main form button[type=submit], main form button:not([type])").last().click();
  const field = page.getByLabel("WhatsApp number", { exact: true });
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveValue(taken.mobile);
});

test("an admin replaces the filled-in number by typing and by pasting, and that number is saved", async ({ page, context }) => {
  const target = await seedUser();
  await signInAs(context, { role: "admin" });
  await page.goto(`/admin/members/${target.id}`);
  const field = page.getByLabel("Change WhatsApp number");
  await expect(field).toHaveValue(target.mobile);
  const stored = async () => (await snapshot()).users.find((u) => u.id === target.id)!.mobile;
  const ways: [string, "type" | "paste", string][] = [
    ["9111111111", "type", "9111111111"], ["09222222222", "type", "9222222222"], ["919333333333", "type", "9333333333"],
    ["9444444444", "paste", "9444444444"], ["09555555555", "paste", "9555555555"], ["+91 96666 66666", "paste", "9666666666"],
    ["919777777777", "paste", "9777777777"], ["૯૮૮૮૮૮૮૮૮૮", "paste", "9888888888"],
  ];
  for (const [text, way, expected] of ways) {
    await field.selectText();
    if (way === "type") await field.pressSequentially(text);
    else await page.evaluate((t) => document.execCommand("insertText", false, t), text);
    expect([text, way, await field.inputValue()]).toEqual([text, way, expected]);
    await page.getByLabel(/I confirmed this change/).check();
    await page.getByRole("button", { name: "Save" }).last().click();
    await expect(page.getByRole("link", { name: expected })).toBeVisible();
    expect([text, way, await stored()]).toEqual([text, way, expected]);
    await expect(field).toHaveValue(expected);
  }
});
