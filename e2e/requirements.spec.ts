import type { Browser } from "@playwright/test";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { bookings, requirements, users } from "../src/db/schema";
import { callAction, result } from "./direct-call";
import { dayFromNow, db, expect, PASSWORD, seedBooking, seedPost, seedUser, signInAs, snapshot, test } from "./fixtures";

async function secondPerson(browser: Browser, baseURL: string, options: Parameters<typeof seedUser>[0]) {
  const context = await browser.newContext({ baseURL });
  await context.addCookies([{ name: "lang", value: "en", url: baseURL }]);
  const user = await signInAs(context, options);
  return { user, context, page: await context.newPage() };
}

test("from post to confirmed booking and cancellation, with both bells", async ({ page, context, browser, baseURL }) => {
  const poster = await signInAs(context, { fullName: "Poster Patel", categoryIds: [6] });
  const member = await secondPerson(browser, baseURL!, { fullName: "Member Mehta", categoryIds: [1] });
  await page.goto("/requirements/new");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByText("Choose dates from today up to one year ahead.")).toBeVisible();
  await page.getByLabel("Date").fill(dayFromNow(3));
  await page.getByLabel("Type of work").selectOption("1");
  await page.getByLabel("City").selectOption("1");
  await page.getByLabel("People needed").fill("21");
  await page.getByLabel("Details").fill("Evening event");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByLabel("People needed")).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByLabel("Details")).toHaveValue("Evening event");
  await expect(page.getByLabel("Date")).toHaveValue(dayFromNow(3));
  await page.getByLabel("People needed").fill("1");
  await page.getByRole("button", { name: "Post", exact: true }).click();
  await expect(page).toHaveURL(/\/requirements\/[0-9a-f-]{36}$/);
  const url = page.url();

  const theirs = member.page;
  await theirs.goto("/home");
  await expect(theirs.getByRole("link", { name: "Notifications: 1" })).toBeVisible();
  await expect(theirs.getByRole("heading", { name: "Pending requirements (1)" })).toBeVisible();
  await theirs.getByText("Matches your work").click();
  await theirs.getByRole("button", { name: "I'm interested" }).click();
  await expect(theirs.getByText("You are interested. Waiting for the decision.")).toBeVisible();
  await expect(theirs.getByRole("link", { name: /Call/ })).toHaveCount(0);

  await page.reload();
  await expect(page.getByRole("link", { name: "Notifications: 1" })).toBeVisible();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await expect(page.getByText("Waiting for reply")).toBeVisible();

  await theirs.goto("/notifications");
  await expect(theirs.getByRole("heading", { name: "Waiting for your reply" })).toBeVisible();
  await theirs.reload();
  await expect(theirs.getByRole("link", { name: "Notifications: 1" })).toBeVisible();
  await theirs.goto(url);
  await expect(theirs.getByRole("link", { name: /Call/ })).toBeVisible();
  const [{ mobile }] = await db.select({ mobile: users.mobile }).from(users).where(eq(users.id, poster.id));
  await expect(theirs.getByRole("link", { name: /Call/ })).toHaveAttribute("href", `tel:+91${mobile}`);
  await expect(theirs.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", `https://wa.me/91${mobile}`);
  await theirs.getByRole("button", { name: "Accept and confirm" }).click();
  await expect(theirs.getByText("Your booking is confirmed")).toBeVisible();
  await expect(theirs.getByText("Filled")).toBeVisible();

  await page.goto("/notifications");
  await expect(page.getByText("Member Mehta: Booking confirmed")).toBeVisible();
  await expect(page.getByRole("link", { name: "Notifications: 0" })).toBeVisible();
  await page.goto(url);
  await page.locator("summary", { hasText: "Cancel booking" }).click();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.getByText("Booking cancelled")).toBeVisible();
  await expect(page.getByText("Open", { exact: true })).toBeVisible();
  await theirs.reload();
  await expect(theirs.getByText("Booking or post cancelled")).toBeVisible();
  await expect(theirs.getByRole("link", { name: "Notifications: 1" })).toBeVisible();
  await member.context.close();
});

test("invite from a member page, copy a post, share, and cancel a post", async ({ page, context }) => {
  const member = await seedUser({ fullName: "Invited Person" });
  const user = await signInAs(context);
  const post = await seedPost(user.id, { note: "Bring lights", area: "Adajan", peopleNeeded: 4, cityId: 3 });
  const foreign = await seedPost(member.id, { note: "Secret note" });
  await page.goto(`/members/${member.id}`);
  await page.getByLabel("Choose one of your posts").selectOption(post.id);
  await page.getByRole("button", { name: "Invite to your requirement" }).click();
  await expect(page.getByText("Invitation sent.")).toBeVisible();
  await page.goto(`/requirements/${post.id}`);
  await page.evaluate(() => { window.open = (url) => { document.title = String(url); return null; }; });
  await page.getByRole("button", { name: "Share on WhatsApp" }).click();
  const shared = new URL(await page.title());
  expect(shared.origin).toBe("https://wa.me");
  expect(shared.searchParams.get("text")).toContain(page.url());
  await page.getByRole("link", { name: "Copy this post" }).click();
  await expect(page.getByLabel("Details")).toHaveValue("Bring lights");
  await expect(page.getByLabel("People needed")).toHaveValue("4");
  await expect(page.getByLabel("City")).toHaveValue("3");
  await expect(page.getByLabel("Date")).toHaveValue("");
  for (const copy of [foreign.id, "x", crypto.randomUUID()]) {
    await page.goto(`/requirements/new?copy=${copy}`);
    await expect(page.getByLabel("Details")).toHaveValue("");
    expect(await page.content()).not.toContain("Secret note");
  }
  expect(await page.locator("form [name]").evaluateAll((e) => e.map((x) => x.getAttribute("name")).filter((n) => !n!.startsWith("$")).sort()))
    .toEqual(["area", "categoryId", "cityId", "day", "note", "peopleNeeded"]);
  await page.goto(`/requirements/${post.id}`);
  await page.locator("summary", { hasText: "Cancel this post" }).click();
  await page.getByRole("button", { name: "Cancel this post" }).click();
  await expect(page.getByText("Cancelled", { exact: true })).toBeVisible();
  expect((await db.select().from(bookings))[0].status).toBe("cancelled");
});

test("pressing a booking button twice makes one booking", async ({ page, context }) => {
  const post = await seedPost((await seedUser()).id);
  await signInAs(context);
  await page.goto(`/requirements/${post.id}`);
  await page.getByRole("button", { name: "I'm interested" }).dblclick();
  await expect(page.getByText("You are interested.")).toBeVisible();
  expect(await db.select().from(bookings)).toHaveLength(1);
});

test("a shared link leads back after login, and other addresses do not", async ({ page }) => {
  const [poster, member] = [await seedUser(), await seedUser()];
  const post = await seedPost(poster.id);
  await page.goto(`/requirements/${post.id}`);
  await expect(page).toHaveURL(new RegExp(`/login\\?next=.*${post.id}$`));
  await page.getByLabel("WhatsApp number").fill(member.mobile);
  await page.getByLabel("Password").fill("wrong");
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page.getByText("The WhatsApp number or password is not correct.")).toBeVisible();
  await page.getByLabel("WhatsApp number").fill(member.mobile);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(`/requirements/${post.id}`);
  await page.context().clearCookies({ name: "__Host-session" });
  await page.goto("/login?next=https://evil.example/");
  await page.getByLabel("WhatsApp number").fill(member.mobile);
  await page.getByLabel("Password").fill(PASSWORD);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL("/home");
});

test("what each viewer can find in the page source and in the data sent to the browser", async ({ context }) => {
  const [poster, a, b, stranger] = [await seedUser({ fullName: "Poster Patel" }), await seedUser({ fullName: "Asha Offer" }),
    await seedUser({ fullName: "Bina Booked" }), await seedUser()];
  const post = await seedPost(poster.id, { peopleNeeded: 3 });
  await seedBooking(post, a.id, "interested");
  await seedBooking(post, b.id, "confirmed");
  const signInUser = async (user: { id: string }) => {
    const { createHash, randomBytes } = await import("node:crypto");
    const token = randomBytes(32).toString("base64url");
    await db.execute(`insert into sessions (user_id, token_hash, expires_at) values ('${user.id}', '${createHash("sha256").update(token).digest("hex")}', now() + interval '1 hour')`);
    await context.addCookies([{ name: "__Host-session", value: token, domain: "localhost", path: "/", secure: true, httpOnly: true, sameSite: "Lax" }]);
  };
  const facts = { posterNumber: poster.mobile, offerName: "Asha Offer", offerNumber: a.mobile, bookedName: "Bina Booked", bookedNumber: b.mobile };
  const sees = async (path: string) => {
    const text = await (await context.request.get(path)).text() + await (await context.request.get(path, { headers: { RSC: "1" } })).text();
    expect(text).toContain("Poster Patel");
    return Object.entries(facts).filter(([, fact]) => text.includes(fact)).map(([name]) => name);
  };
  const page = `/requirements/${post.id}`;
  await signInUser(poster);
  expect(await sees(page)).toEqual(["offerName", "offerNumber", "bookedName", "bookedNumber"]);
  await signInUser(a);
  expect(await sees(page)).toEqual([]);
  await signInUser(b);
  expect(await sees(page)).toEqual(["posterNumber"]);
  await signInUser(stranger);
  for (const path of [page, "/requirements", "/home", "/notifications"]) expect([path, await sees(path)]).toEqual([path, []]);
  await signInAs(context, { role: "admin" });
  expect(await sees(page)).toEqual([]);
});

for (const status of ["pending", "rejected"] as const) {
  test(`a ${status} member gets a note on the list and "not found" elsewhere`, async ({ page, context }) => {
    const post = await seedPost((await seedUser({ fullName: "Poster Patel" })).id);
    await signInAs(context, { status });
    await page.goto("/requirements");
    await expect(page.locator("main")).not.toContainText("Poster Patel");
    await expect(page.locator("main .panel")).toBeVisible();
    for (const path of ["/requirements/new", "/requirements/posts", "/requirements/jobs", "/notifications", `/requirements/${post.id}`, "/admin/log"]) {
      const response = await page.goto(path);
      expect([path, response!.status()]).toEqual([path, 404]);
      expect(await response!.text()).not.toContain("Poster Patel");
    }
  });
}

test("a temporary password must be changed first", async ({ page, context }) => {
  const post = await seedPost((await seedUser()).id);
  await signInAs(context, { mustChangePassword: true });
  for (const path of ["/requirements", "/requirements/new", "/requirements/posts", "/requirements/jobs", "/notifications", `/requirements/${post.id}`]) {
    await page.goto(path);
    await expect(page).toHaveURL("/change-password");
  }
});

test("direct calls with other people's posts and bookings do nothing", async ({ context, baseURL }) => {
  const [poster, member] = [await seedUser(), await seedUser()];
  const post = await seedPost(poster.id, { peopleNeeded: 3 });
  await seedBooking(post, member.id, "confirmed");
  const calls: [string, Record<string, string>][] = [
    ...["select", "reject", "cancel", "invite"].map((step): [string, Record<string, string>] => ["postBookingAction", { requirementId: post.id, memberId: member.id, step }]),
    ["myBookingAction", { requirementId: post.id, step: "accept" }], ["myBookingAction", { requirementId: post.id, step: "cancel" }],
    ["cancelRequirementAction", { requirementId: post.id }], ["removeRequirementAction", { requirementId: post.id }],
  ];
  const run = async (name: string, fields: Record<string, string>) => result(await callAction(context.request, name, fields, baseURL!, `/requirements/${post.id}`));
  for (const who of ["visitor", "member"]) {
    if (who === "member") await signInAs(context);
    const before = await snapshot();
    for (const [name, fields] of calls) {
      expect([who, name, await run(name, fields)]).toEqual([who, name, who === "visitor" ? "/login" : name === "removeRequirementAction" ? 404 : 200]);
    }
    expect(await snapshot()).toEqual(before);
  }
  // The same calls do reach the database for people who may make them.
  await run("myBookingAction", { requirementId: post.id, step: "offer" });
  expect(await db.select().from(bookings)).toHaveLength(2);
  await signInAs(context, { role: "admin" });
  expect(await run("removeRequirementAction", { requirementId: post.id })).toBe(200);
  expect((await db.select().from(requirements))[0].status).toBe("removed");
});

test("an admin removes a post and finds it in the log, page by page", async ({ page, context }) => {
  const poster = await seedUser({ fullName: "Poster Patel" });
  const post = await seedPost(poster.id);
  await signInAs(context, { role: "admin", fullName: "Admin Amin" });
  await page.goto(`/requirements/${post.id}`);
  await page.locator("summary", { hasText: "Remove this post (admin)" }).click();
  await page.getByRole("button", { name: "Remove this post (admin)" }).click();
  await expect(page.getByText("Removed by an admin")).toBeVisible();
  await page.goto("/admin/log");
  await expect(page.locator("main li")).toHaveText(/Admin Amin removed a post of Poster Patel/);
  await db.execute(`insert into audit_log (actor_id, target_id, action) select '${poster.id}', '${poster.id}', 'name_changed' from generate_series(1, 50)`);
  await page.reload();
  await expect(page.locator("main li")).toHaveCount(50);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.locator("main li")).toHaveCount(1);
  await page.getByRole("link", { name: "Previous" }).click();
  await expect(page.locator("main li")).toHaveCount(50);
});

test("filters and pages on the requirements list", async ({ page, context }) => {
  const poster = await seedUser();
  for (let i = 0; i < 21; i++) await seedPost(poster.id, { categoryId: 2 });
  await seedPost(poster.id, { categoryId: 3, area: "Only This" });
  await signInAs(context);
  await page.goto("/requirements?category=2");
  await expect(page.getByRole("heading", { name: "Pending requirements (21)" })).toBeVisible();
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page).toHaveURL("/requirements?category=2&page=2");
  await expect(page.locator("main li")).toHaveCount(1);
  await page.getByLabel("Type of work").selectOption("3");
  await page.getByRole("button", { name: "Search" }).click();
  await expect(page.getByText("Only This")).toBeVisible();
  for (const query of ["category=abc", "page=-1", "page=99999999999", "category=1&category=2", "city=%00"]) {
    expect([query, (await page.goto(`/requirements?${query}`))!.status()]).toEqual([query, 200]);
  }
  await page.goto("/requirements?date=2020-01-01");
  await expect(page.getByText("Choose dates from today up to one year ahead.")).toBeVisible();
  await expect(page.locator("main li")).toHaveCount(0);
});

test("a suspended person's number disappears from the post", async ({ page, context }) => {
  const member = await seedUser();
  const user = await signInAs(context);
  const post = await seedPost(user.id);
  await seedBooking(post, member.id, "confirmed");
  await db.update(users).set({ status: "suspended" }).where(eq(users.id, member.id));
  await page.goto(`/requirements/${post.id}`);
  await expect(page.getByText("This account is no longer active.")).toBeVisible();
  expect(await page.content()).not.toContain(member.mobile);
});

test("accept with the keyboard only", async ({ page, context }) => {
  const post = await seedPost((await seedUser()).id);
  const user = await signInAs(context);
  await seedBooking(post, user.id, "selected", true);
  await page.goto(`/requirements/${post.id}`);
  const accept = page.getByRole("button", { name: "Accept and confirm" });
  for (let i = 0; i < 40 && !(await accept.evaluate((e) => e === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(accept).toBeFocused();
  expect(await accept.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe("solid");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Your booking is confirmed")).toBeVisible();
});

test("many booking steps and page views at once all get an answer", async ({ context, baseURL }) => {
  const poster = await seedUser({ fullName: "Poster Patel" });
  const posts = [];
  for (let i = 0; i < 30; i++) posts.push(await seedPost(poster.id));
  await signInAs(context);
  const start = Date.now();
  const [offers, pages] = await Promise.all([
    Promise.all(posts.map((p) => callAction(context.request, "myBookingAction", { requirementId: p.id, step: "offer" }, baseURL!, `/requirements/${p.id}`))),
    Promise.all(Array.from({ length: 30 }, () => context.request.get("/home"))),
  ]);
  console.log(`30 offers and 30 pages at once: ${Date.now() - start} ms`);
  expect([...offers, ...pages].map((r) => r.status()).filter((s) => s !== 200)).toEqual([]);
  expect(await db.select().from(bookings)).toHaveLength(30);
  expect(Date.now() - start).toBeLessThan(10_000);
});

test("when another change is stuck, forms say so in seconds and work again afterwards", async ({ page, context }) => {
  const post = await seedPost((await seedUser()).id);
  const target = await seedUser();
  await signInAs(context, { role: "admin" });
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  try {
    const attempts: [string, () => Promise<void>, string][] = [
      [`/requirements/${post.id}`, () => page.getByRole("button", { name: "I'm interested" }).click(), "You are interested."],
      [`/admin/members/${target.id}`, async () => {
        await page.getByLabel("Full name").fill("Kept Text");
        await page.getByRole("button", { name: "Save" }).first().click();
      }, "Saved."],
    ];
    for (const [path, submit, success] of attempts) {
      await page.goto(path);
      await client.query("begin");
      await client.query("select pg_advisory_xact_lock(740100)");
      await submit();
      await expect(page.getByText("Something went wrong")).toBeVisible({ timeout: 9000 });
      expect(await db.select().from(bookings)).toHaveLength(path.startsWith("/req") ? 0 : 1);
      if (path.startsWith("/admin")) await expect(page.getByLabel("Full name")).toHaveValue("Kept Text");
      await client.query("rollback");
      await submit();
      await expect(page.getByText(success)).toBeVisible();
    }
  } finally {
    await client.end();
  }
});
