import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { equipment, users } from "@/db/schema";
import { today } from "@/lib/calendar";
import { markDays } from "@/services/calendar";
import { type DirectorySearch, getListedMember, searchMembers } from "@/services/directory";
import { savePhoto } from "@/services/members";
import { db, resetDb, seedEquipment, seedUser } from "./support/db";

beforeEach(resetDb);
afterAll(resetDb);

const names = async (search: Partial<DirectorySearch> = {}) =>
  (await searchMembers({ page: 1, ...search })).rows.map((r) => r.fullName);
const day = new Date(Date.parse(today()) + 10 * 86_400_000).toISOString().slice(0, 10);

describe("who is listed", () => {
  it("only approved people with a category, admins included", async () => {
    await seedUser({ fullName: "Approved" });
    await seedUser({ fullName: "Admin With Work", role: "admin" });
    const hidden = [
      await seedUser({ fullName: "CLI Admin", role: "admin", categoryIds: [] }),
      await seedUser({ status: "pending" }), await seedUser({ status: "rejected" }), await seedUser({ status: "suspended" }),
    ];
    expect(await names()).toEqual(["Admin With Work", "Approved"]);
    for (const { id } of hidden) expect(await getListedMember(id)).toBeNull();
    expect(await getListedMember(crypto.randomUUID())).toBeNull();
  });
  it("suspended and rejected people vanish at once", async () => {
    const user = await seedUser();
    expect(await getListedMember(user.id)).not.toBeNull();
    for (const status of ["suspended", "rejected"] as const) {
      await db.update(users).set({ status }).where(eq(users.id, user.id));
      expect(await getListedMember(user.id)).toBeNull();
      expect(await names()).toEqual([]);
    }
  });
});

describe("search", () => {
  it("combines work, city, equipment and name", async () => {
    const a = await seedUser({ fullName: "Asha", categoryIds: [1, 4], profile: { cityId: 5 } });
    const b = await seedUser({ fullName: "Bhavin", categoryIds: [1], profile: { cityId: 5 } });
    const c = await seedUser({ fullName: "Chirag", categoryIds: [4], profile: { cityId: 6 } });
    await seedEquipment(a.id, "Sony A7 IV", "Canon 50mm");
    await seedEquipment(b.id, "Canon A7 Lookalike", "Sony 85mm");
    await seedEquipment(c.id, "Sony A7 III");
    expect(await names({ categoryId: 1 })).toEqual(["Asha", "Bhavin"]);
    expect(await names({ cityId: 6 })).toEqual(["Chirag"]);
    expect(await names({ categoryId: 4, cityId: 5 })).toEqual(["Asha"]);
    expect(await names({ equipment: "sony a7" })).toEqual(["Asha", "Chirag"]);
    expect(await names({ equipment: "A7   sony" })).toEqual(["Asha", "Chirag"]);
    expect(await names({ equipment: "sony 50mm" })).toEqual([]);
    expect(await names({ equipment: "canon", name: "bha" })).toEqual(["Bhavin"]);
    expect(await names({ categoryId: 1, cityId: 5, equipment: "sony a7", name: "ASH" })).toEqual(["Asha"]);
    expect(await names({ categoryId: 999 })).toEqual([]);
  });
  it("uses every word of a long equipment search", async () => {
    await seedEquipment((await seedUser({ fullName: "Has It" })).id, "Canon RF 24 70 mm f2.8 L IS");
    await seedEquipment((await seedUser({ fullName: "Has Not" })).id, "Canon RF 24 70 mm f2.8");
    expect(await names({ equipment: "canon rf 24 70 mm f2.8 L IS" })).toEqual(["Has It"]);
  });
  describe("by type of equipment", () => {
    const own = async (fullName: string, ...items: [(typeof equipment.$inferInsert)["kind"], string, string][]) => {
      const { id } = await seedUser({ fullName });
      await db.insert(equipment).values(items.map(([kind, brand, model]) => ({ userId: id, kind, brand, model })));
    };
    beforeEach(async () => {
      await own("Camera", ["camera", "Sony", "A7 IV"]);
      await own("Drone", ["drone", "DJI", "Mini 4 Pro"]);
      await own("Lens", ["lens", "Canon", "50mm"]);
      await own("Mixed", ["lens", "Sony", "85mm"], ["camera", "Canon", "R5"]);
      await own("Other", ["other", "Manfrotto", "Tripod"]);
      await own("Sound", ["audio", "Rode", "Wireless GO"], ["gimbal", "DJI", "RS 3"], ["light", "Godox", "AD200"]);
    });
    it.each<[string, string[]]>([
      ["drone", ["Drone"]], ["DRONES", ["Drone"]], ["ડ્રોન", ["Drone"]],
      ["lens", ["Lens", "Mixed"]], ["lenses", ["Lens", "Mixed"]], ["લેન્સ", ["Lens", "Mixed"]],
      ["camera", ["Camera", "Mixed"]], ["cameras", ["Camera", "Mixed"]], ["કેમેરા", ["Camera", "Mixed"]],
      ["gimbal", ["Sound"]], ["stabiliser", ["Sound"]], ["lights", ["Sound"]], ["audio", ["Sound"]],
    ])("%s finds items of that type", async (text, expected) => expect(await names({ equipment: text })).toEqual(expected));
    it.each<[string, string[]]>([
      ["sony camera", ["Camera"]], ["camera sony", ["Camera"]], ["sony lens", ["Mixed"]], ["sony lenses", ["Mixed"]], ["canon CAMERAS", ["Mixed"]], ["canon camera", ["Mixed"]],
      ["canon lens 85mm", []], ["dji drone mini", ["Drone"]], ["dji camera", []], ["camera lens", []],
    ])("%s must match one and the same item", async (text, expected) => expect(await names({ equipment: text })).toEqual(expected));
    it.each<[string, string[]]>([
      ["other", []], ["equipment", []], ["અન્ય", []], ["or", []], ["અથવા", []], ["es", ["Sound"]], ["des", []], ["canon es", []], ["dr", []], ["a7", ["Camera"]], ["rs", ["Sound"]],
      ["sony", ["Camera", "Mixed"]], ["canon", ["Lens", "Mixed"]], ["tripod", ["Other"]], ["dronex", []], ["amera", []], ["%", []],
    ])("%s is not widened to a type", async (text, expected) => expect(await names({ equipment: text })).toEqual(expected));
    it("still finds a type word written in a brand or model", async () => {
      await own("Speedlight", ["other", "Nikon", "Speedlight SB-700"]);
      expect(await names({ equipment: "light" })).toEqual(["Sound", "Speedlight"]);
      expect(await names({ equipment: "nikon light" })).toEqual(["Speedlight"]);
    });
  });
  it("treats wildcards and quotes as text", async () => {
    const user = await seedUser({ fullName: "100% આશા_1" });
    await seedEquipment(user.id, "Sony 100%_x");
    await seedEquipment((await seedUser({ fullName: "Other" })).id, "Sony A1");
    for (const text of ["%", "_", "100%"]) {
      expect(await names({ name: text })).toEqual(["100% આશા_1"]);
      expect(await names({ equipment: text })).toEqual(["100% આશા_1"]);
    }
    expect(await names({ name: "આશા" })).toHaveLength(1);
    expect(await names({ name: "' or 1=1 --", equipment: "\\" })).toEqual([]);
  });
  it("with a date: leaves out booked, puts available first, then unmarked", async () => {
    const [unmarked, available, booked, otherDay] = [await seedUser({ fullName: "A unmarked" }), await seedUser({ fullName: "Z available" }),
      await seedUser({ fullName: "B booked" }), await seedUser({ fullName: "C other day" })];
    await markDays(available.id, [day], "available");
    await markDays(booked.id, [day], "booked");
    await markDays(otherDay.id, [today()], "booked");
    const { rows, total } = await searchMembers({ page: 1, day });
    expect(rows.map((r) => [r.fullName, r.dayStatus])).toEqual([["Z available", "available"], ["A unmarked", null], ["C other day", null]]);
    expect(total).toBe(3);
    expect(await names()).toEqual(["A unmarked", "B booked", "C other day", "Z available"]);
    expect(unmarked.id).toBe(rows[1].id);
  });
  it("pages by 20 without repeats, keeping the order by availability", async () => {
    for (let i = 0; i < 45; i++) {
      const user = await seedUser({ fullName: "Same Name" });
      if (i >= 22) await markDays(user.id, [day], "available");
    }
    const pages = await Promise.all([1, 2, 3].map((page) => searchMembers({ page, day })));
    expect(pages.map((p) => p.rows.length)).toEqual([20, 20, 5]);
    expect(pages[0]).toMatchObject({ total: 45, pages: 3 });
    const all = pages.flatMap((p) => p.rows);
    expect(new Set(all.map((r) => r.id)).size).toBe(45);
    expect(all.map((r) => !!r.dayStatus)).toEqual([...Array(23).fill(true), ...Array(22).fill(false)]);
    expect((await searchMembers({ page: 2_000_000_000 })).page).toBe(3);
  });
});

describe("what is returned", () => {
  it("the list holds no contact details; the page holds no private fields", async () => {
    const user = await seedUser({
      statusReason: "private-reason", profile: { email: "asha@example.com", instagram: "https://www.instagram.com/asha" },
    });
    await savePhoto(user.id, Buffer.from("x"));
    const list = JSON.stringify(await searchMembers({ page: 1 }));
    for (const secret of [user.mobile, "asha@example.com", "instagram", "private-reason", "argon2"]) expect(list).not.toContain(secret);
    const member = await getListedMember(user.id);
    expect(Object.keys(member!).sort()).toEqual(["area", "bio", "categories", "city", "email", "experienceYears", "facebook", "fullName", "id",
      "instagram", "mobile", "photoAt", "software"]);
  });
});

it("searches 500 members with equipment and calendars quickly", { timeout: 60_000 }, async () => {
  await db.execute(`
    with u as (insert into users (mobile, password_hash, status)
      select (7000000000 + n)::text, 'x', 'approved' from generate_series(1, 500) n returning id, mobile),
    p as (insert into profiles (user_id, full_name, city_id)
      select id, 'Member ' || mobile, right(mobile, 3)::int % 29 + 1 from u),
    c as (insert into member_categories select id, right(mobile, 3)::int % 6 + 1 from u),
    e as (insert into equipment (user_id, kind, brand, model)
      select id, 'camera', (array['Sony', 'Canon', 'Nikon'])[n % 3 + 1], 'Model ' || n || ' A' || right(mobile, 2) from u, generate_series(1, 15) n)
    insert into calendar_days select id, '${today()}'::date + d, (case when d % 3 = 0 then 'booked' else 'available' end)::day_status
      from u, generate_series(0, 200) d`);
  const searches: Partial<DirectorySearch>[] = [{}, { day }, { equipment: "sony a7" }, { name: "member 70" },
    { day, categoryId: 1, cityId: 2, equipment: "canon model", name: "member" }, { day, equipment: "zzz" }, { day, page: 20 }];
  // In use, the database refreshes these by itself. Straight after a bulk insert it may still plan
  // for the empty tables left by the previous test, which makes searches take seconds.
  await db.execute("analyze users, profiles, member_categories, equipment, calendar_days");
  await searchMembers({ page: 1 });
  for (const search of searches) {
    const start = performance.now();
    await searchMembers({ page: 1, ...search });
    const ms = Math.round(performance.now() - start);
    console.log(`${JSON.stringify(search)}: ${ms} ms`);
    expect(ms).toBeLessThan(500);
  }
});
