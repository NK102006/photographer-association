import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import sharp from "sharp";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { loginAction } from "@/actions/auth";
import { addPhotoAction, addVideoAction, removeItemAction, removeMemberItemAction } from "@/actions/portfolio";
import { GET } from "@/app/api/portfolio/[id]/route";
import { auditLog, portfolio, unusedFiles, users } from "@/db/schema";
import { processPortfolioPhoto } from "@/lib/photo";
import { storage } from "@/lib/storage";
import { videoLink, videoSchema } from "@/lib/validation";
import { getListedMember, searchMembers } from "@/services/directory";
import { deleteMember, setStatus } from "@/services/members";
import { addPhoto, addVideo, cleanUpFiles, getPortfolio, removeItem } from "@/services/portfolio";
import { countNotifications, listPending } from "@/services/requirements";
import { db, PASSWORD, resetDb, seedUser, snapshot, storedFiles, UPLOADS } from "./support/db";
import { form, newBrowser, outcome } from "./support/request";

beforeEach(resetDb);
afterEach(() => { vi.restoreAllMocks(); });
afterAll(resetDb);

const picture = (width = 40, height = 30) => sharp({ create: { width, height, channels: 3, background: "#a33" } });
const jpeg = await picture().jpeg().toBuffer();
/** What a processed photo looks like to the service. */
const ready = { large: Buffer.from("large"), small: Buffer.from("small"), width: 4, height: 3 };

async function signIn(options: Parameters<typeof seedUser>[0] = {}) {
  newBrowser();
  const user = await seedUser(options);
  await outcome(loginAction({}, form({ mobile: user.mobile, password: PASSWORD })));
  return user;
}
const upload = (data: Buffer = jpeg) => outcome(addPhotoAction(form({ photo: new Blob([new Uint8Array(data)]) })));
const video = (title: string, link: string) => outcome(addVideoAction({}, form({ title, link })));
const YOUTUBE = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
const photosOf = async (id: string) => (await getPortfolio(id)).photos;
const quiet = () => vi.spyOn(console, "error").mockImplementation(() => {});
const makeDue = () => db.update(unusedFiles).set({ dueAt: new Date(Date.now() - 1000) });

it("uses the test folder", () => {
  expect(process.env.STORAGE_DIR).toBe(".uploads-test");
  expect(process.env.S3_BUCKET).toBe("");
});

describe("photo processing", () => {
  it("makes two uncropped sizes, turned upright, without metadata", async () => {
    const input = await picture(3000, 2000).jpeg().withExif({ IFD0: { Copyright: "secret-owner" }, IFD3: { GPSLatitudeRef: "N", GPSLatitude: "22/1 18/1 0/1" } })
      .withMetadata({ orientation: 6 }).toBuffer();
    const photo = (await processPortfolioPhoto(input))!;
    expect([photo.width, photo.height]).toEqual([1067, 1600]);
    for (const [data, width, height] of [[photo.large, 1067, 1600], [photo.small, 427, 640]] as const) {
      const meta = await sharp(data).metadata();
      expect(meta).toMatchObject({ format: "webp", width, height });
      expect([meta.exif, meta.xmp, meta.icc, meta.orientation]).toEqual([undefined, undefined, undefined, undefined]);
      expect(data.includes("secret-owner")).toBe(false);
    }
  });
  it("does not enlarge, and takes JPEG, PNG and WebP of odd shapes", async () => {
    for (const data of [jpeg, await picture().png().toBuffer(), await picture().webp().toBuffer()]) {
      expect(await processPortfolioPhoto(data)).toMatchObject({ width: 40, height: 30 });
    }
    expect(await processPortfolioPhoto(await picture(4000, 2).png().toBuffer())).toMatchObject({ width: 1600, height: 1 });
    expect(await processPortfolioPhoto(await picture(1, 1).png().toBuffer())).toMatchObject({ width: 1, height: 1 });
  });
  it("refuses everything else", async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><image href="file:///c:/x"/></svg>');
    const bad = { empty: Buffer.alloc(0), svg, gif: await picture().gif().toBuffer(), text: Buffer.from("hello"), cut: jpeg.subarray(0, 40),
      "only a signature": Buffer.from([0xff, 0xd8, 0xff]), "over 4 MB": Buffer.concat([jpeg, Buffer.alloc(4 * 1024 * 1024)]),
      "too many pixels": await sharp({ create: { width: 8000, height: 7000, channels: 3, background: "#fff" } }).png().toBuffer() };
    for (const [name, data] of Object.entries(bad)) expect([name, await processPortfolioPhoto(data)]).toEqual([name, null]);
  });
});

describe("video links", () => {
  it.each([
    ["https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s&list=x", YOUTUBE], ["youtu.be/dQw4w9WgXcQ?si=abc", YOUTUBE], ["http://m.youtube.com/watch?v=dQw4w9WgXcQ", YOUTUBE],
    ["https://youtube.com/shorts/dQw4w9WgXcQ?feature=share", YOUTUBE], ["https://www.youtube.com/live/dQw4w9WgXcQ", YOUTUBE], ["YOUTUBE.com/embed/dQw4w9WgXcQ/", YOUTUBE],
    ["https://www.instagram.com/reel/Cx1234567_-/?igsh=abc", "https://www.instagram.com/reel/Cx1234567_-/"], ["instagram.com/reels/Cx1234567", "https://www.instagram.com/reel/Cx1234567/"],
    ["https://www.instagram.com/some.name/p/Cx1234567/", "https://www.instagram.com/p/Cx1234567/"],
  ])("%s", (typed, stored) => expect(videoLink(typed)).toBe(stored));
  it.each(["", "x", "javascript:alert(1)", "https://evil.example/watch?v=dQw4w9WgXcQ", "https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ",
    "https://youtube.com@evil.example/watch?v=dQw4w9WgXcQ", "https://user:x@youtube.com/watch?v=dQw4w9WgXcQ", "https://youtube.com:8443/watch?v=dQw4w9WgXcQ",
    "https://www.youtube.com/@channel", "https://www.youtube.com/playlist?list=PL1234567890", "https://www.youtube.com/watch?v=short", "https://www.youtube.com/watch?v=dQw4w9WgXc%22",
    "https://www.instagram.com/some.name/", "https://www.instagram.com/stories/some.name/123456789/", "https://vimeo.com/123", "ftp://youtube.com/watch?v=dQw4w9WgXcQ",
  ])("refuses %s", (typed) => expect(videoLink(typed)).toBeNull());
  it("does not turn an Instagram share address, which holds no post id, into another address", () => {
    // Kept as it is or refused are both fine; a reel address made from it would lead nowhere.
    for (const kind of ["reel", "p"]) expect(videoLink(`https://www.instagram.com/share/${kind}/BAbcdefghij/`)).not.toBe(`https://www.instagram.com/${kind}/BAbcdefghij/`);
  });
  it.each([
    ["https://www.instagram.com/share/reel/BAbcdefghij/?igsh=abc#x", "https://www.instagram.com/share/reel/BAbcdefghij/"],
    ["instagram.com/share/p/BAb_def-hij", "https://www.instagram.com/share/p/BAb_def-hij/"],
    ["https://www.instagram.com/share.me/reel/Cx1234567/", "https://www.instagram.com/reel/Cx1234567/"],
    ["https://www.instagram.com/share/BAbcdefghij/", null], ["https://www.instagram.com/share/reel/", null], ["https://www.instagram.com/share/tv/BAbcdefghij/", null],
    ["https://www.instagram.com/share/reel/BAbcdefghij/more", null], ["https://evil.example/share/reel/BAbcdefghij/", null],
  ])("share link %s", (typed, stored) => expect(videoLink(typed)).toBe(stored));
  it("stores an Instagram share link once, as it is", async () => {
    const user = await signIn();
    expect(await video("Reel", "https://www.instagram.com/share/reel/BAbcdefghij/?igsh=abc")).toMatchObject({ ok: true });
    await video("Again", "https://www.instagram.com/share/reel/BAbcdefghij");
    expect((await getPortfolio(user.id)).videos.map((v) => v.link)).toEqual(["https://www.instagram.com/share/reel/BAbcdefghij/"]);
  });
  it("needs a title of at most 80 characters", () => {
    expect(videoSchema.safeParse({ title: "x".repeat(80), link: YOUTUBE }).success).toBe(true);
    for (const title of ["", " ", "x".repeat(81), null]) expect(videoSchema.safeParse({ title, link: YOUTUBE }).success).toBe(false);
    for (const link of [null, `${YOUTUBE}&x=${"y".repeat(500)}`]) expect(videoSchema.safeParse({ title: "x", link }).success).toBe(false);
  });
});

describe("who may do what", () => {
  it("nobody without an approved account and an own password", async () => {
    const owner = await seedUser();
    await addPhoto(owner.id, ready);
    const [item] = await photosOf(owner.id);
    const visitors: [string, () => Promise<unknown>, object][] = [
      ["signed out", async () => newBrowser(), { redirect: "/login" }], ["pending", () => signIn({ status: "pending" }), { notFound: true }],
      ["rejected", () => signIn({ status: "rejected" }), { notFound: true }], ["temporary", () => signIn({ mustChangePassword: true }), { redirect: "/change-password" }],
      ["pending admin", () => signIn({ role: "admin", status: "pending" }), { notFound: true }],
    ];
    for (const [who, enter, expected] of visitors) {
      await enter();
      const before = await snapshot();
      const results = [await upload(), await video("x", YOUTUBE), await outcome(removeItemAction({}, form({ id: item.id }))),
        await outcome(removeMemberItemAction({}, form({ memberId: owner.id, id: item.id })))];
      expect([who, results]).toEqual([who, results.map(() => expected)]);
      expect(await snapshot()).toEqual(before);
    }
    expect(storedFiles()).toHaveLength(2);
  });
  it("two members' items stay apart, whatever is sent", async () => {
    const other = await seedUser();
    await addPhoto(other.id, ready);
    await addVideo(other.id, { title: "Other", link: YOUTUBE });
    const { photos: [photo], videos: [clip] } = await getPortfolio(other.id);
    const user = await signIn();
    expect(await upload()).toMatchObject({ ok: true });
    expect(await outcome(addVideoAction({}, form({ title: "Mine", link: "youtu.be/dQw4w9WgXcQ", userId: other.id, memberId: other.id })))).toMatchObject({ ok: true });
    const before = await snapshot();
    for (const id of [photo.id, clip.id, crypto.randomUUID(), "x", ""]) {
      expect(await outcome(removeItemAction({}, form({ id, userId: other.id, memberId: other.id })))).toMatchObject({ ok: true });
      expect(await outcome(removeMemberItemAction({}, form({ id, memberId: other.id })))).toEqual({ notFound: true });
    }
    expect(await snapshot()).toEqual(before);
    expect(storedFiles()).toHaveLength(4);
    expect(await getPortfolio(user.id)).toMatchObject({ photos: [{}], videos: [{ title: "Mine" }] });
    expect((await getPortfolio(other.id)).videos).toMatchObject([{ title: "Other" }]);
  });
  it("admins remove a member's items, which is logged, but not those of another admin or a wrong owner", async () => {
    const [member, bystander, colleague] = [await seedUser(), await seedUser(), await seedUser({ role: "admin" })];
    for (const u of [member, colleague]) { await addPhoto(u.id, ready); await addVideo(u.id, { title: "x", link: YOUTUBE }); }
    const [mine, theirs] = [await getPortfolio(member.id), await getPortfolio(colleague.id)];
    const admin = await signIn({ role: "admin" });
    const remove = (memberId: string, id: string) => outcome(removeMemberItemAction({}, form({ memberId, id })));
    const before = await snapshot();
    expect(await remove(colleague.id, theirs.photos[0].id)).toMatchObject({ message: "err_not_found" });
    await remove(bystander.id, mine.photos[0].id);
    expect(await snapshot()).toEqual(before);
    await remove(member.id, mine.photos[0].id);
    await remove(member.id, mine.videos[0].id);
    await remove(member.id, mine.videos[0].id);
    expect((await db.select().from(auditLog).orderBy(auditLog.id)).map((a) => [a.action, a.actorId, a.targetId]))
      .toEqual([["portfolio_photo_removed", admin.id, member.id], ["portfolio_video_removed", admin.id, member.id]]);
    expect(await getPortfolio(member.id)).toEqual({ photos: [], videos: [] });
    expect(storedFiles()).toHaveLength(2);
  });
  it("the photo address answers only those who may see it, also with a kept copy", async () => {
    const [owner, hidden] = [await seedUser(), await seedUser({ categoryIds: [] })];
    for (const u of [owner, hidden]) await addPhoto(u.id, ready);
    const [photo, unlisted] = [(await photosOf(owner.id))[0].id, (await photosOf(hidden.id))[0].id];
    await addVideo(owner.id, { title: "x", link: YOUTUBE });
    const clip = (await getPortfolio(owner.id)).videos[0].id;
    const get = async (id: string, size = "", etag?: string) => GET(
      new Request(`http://x/api/portfolio/${id}${size}`, { headers: etag ? { "If-None-Match": etag } : {} }), { params: Promise.resolve({ id }) });
    const statuses = async () => [(await get(photo)).status, (await get(photo, "?size=large", `"${photo}-large"`)).status, (await get(unlisted)).status];
    newBrowser();
    expect(await statuses()).toEqual([404, 404, 404]);
    for (const status of ["pending", "rejected"] as const) { await signIn({ status }); expect(await statuses()).toEqual([404, 404, 404]); }
    await signIn({ role: "admin", mustChangePassword: true });
    expect(await statuses()).toEqual([404, 404, 404]);
    await signIn({ role: "admin" });
    expect(await statuses()).toEqual([200, 304, 200]);
    await signIn();
    expect(await statuses()).toEqual([200, 304, 404]);
    const large = await get(photo, "?size=large");
    expect(await large.text()).toBe("large");
    expect(Object.fromEntries(large.headers)).toMatchObject({ "content-type": "image/webp", "cache-control": "private, no-cache", etag: `"${photo}-large"` });
    expect(await (await get(photo, "?size=huge")).text()).toBe("small");
    expect((await get(photo, "", `"${photo}-large"`)).status).toBe(200);
    for (const id of [clip, crypto.randomUUID(), "../../package.json", ""]) expect((await get(id)).status).toBe(404);
    await db.update(users).set({ status: "suspended" }).where(eq(users.id, owner.id));
    expect((await statuses()).slice(0, 2)).toEqual([404, 404]);
  });
});

describe("limits", () => {
  it("keeps 20 photos out of 23 sent at once, without stray files", async () => {
    const user = await seedUser();
    const results = await Promise.all(Array.from({ length: 23 }, () => addPhoto(user.id, ready)));
    expect(results.filter((r) => r === null)).toHaveLength(20);
    expect(results.filter((r) => r === "err_photos_full")).toHaveLength(3);
    expect(storedFiles()).toHaveLength(40);
    expect(await db.select().from(unusedFiles)).toEqual([]);
  });
  it("refuses a photo when full and when 60 were sent in an hour; bad files leave nothing", async () => {
    const user = await signIn();
    for (const data of [Buffer.from("x"), Buffer.alloc(0), Buffer.alloc(4 * 1024 * 1024 + 1)]) expect(await upload(data)).toMatchObject({ message: "err_photo" });
    expect(await outcome(addPhotoAction(form({ photo: "text" })))).toMatchObject({ message: "err_photo" });
    expect([storedFiles(), await db.select().from(unusedFiles)]).toEqual([[], []]);
    await db.insert(portfolio).values(Array.from({ length: 20 }, () => ({ userId: user.id, kind: "photo" as const, width: 1, height: 1 })));
    expect(await upload()).toMatchObject({ message: "err_photos_full" });
    await db.delete(portfolio);
    await db.execute(`update rate_limits set count = 59 where key = 'portfolio-photo:${user.id}'`);
    expect(await upload()).toMatchObject({ ok: true });
    expect(await upload()).toMatchObject({ message: "err_rate" });
    expect(storedFiles()).toHaveLength(2);
  });
  it("keeps 10 videos, and each only once per member, also at once", async () => {
    const [user, other] = [await signIn(), await seedUser()];
    const same = await Promise.all([YOUTUBE, "youtu.be/dQw4w9WgXcQ", "youtube.com/shorts/dQw4w9WgXcQ"].map((link) => video("Same", link)));
    expect(same.filter((r) => "ok" in r && r.ok)).toHaveLength(1);
    expect(await video("Same", YOUTUBE)).toMatchObject({ fields: { link: "err_video_exists" } });
    expect(await addVideo(other.id, { title: "x", link: YOUTUBE })).toBeNull();
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => video("x", `youtu.be/${String(i).padStart(11, "a")}`)));
    expect(results.filter((r) => "ok" in r && r.ok)).toHaveLength(9);
    expect(results.filter((r) => "message" in r && r.message === "err_videos_full")).toHaveLength(3);
    expect((await getPortfolio(user.id)).videos).toHaveLength(10);
  });
  it("shows the newest first", async () => {
    const user = await seedUser();
    for (let i = 0; i < 3; i++) { await addPhoto(user.id, { ...ready, width: 10 + i }); await new Promise((r) => setTimeout(r, 5)); }
    expect((await photosOf(user.id)).map((p) => p.width)).toEqual([12, 11, 10]);
  });
});

describe("when the photo storage fails", () => {
  it.each([[1, 0], [2, 1]])("at file %i of an upload: nothing is shown and the rest is cleaned up after an hour", async (nth, left) => {
    quiet();
    const user = await signIn();
    const put = storage().put.bind(storage());
    let calls = 0;
    vi.spyOn(storage(), "put").mockImplementation(async (key, data) => {
      if (++calls === nth) throw new Error("storage is down");
      return put(key, data);
    });
    await expect(upload()).rejects.toThrow("storage is down");
    expect(await photosOf(user.id)).toEqual([]);
    expect(storedFiles()).toHaveLength(left);
    const [row] = await db.select().from(unusedFiles);
    expect((row.dueAt.getTime() - Date.now()) / 60_000).toBeCloseTo(60, 0);
    expect(await upload()).toMatchObject({ ok: true });
    expect(storedFiles()).toHaveLength(left + 2);
    await makeDue();
    expect(await upload()).toMatchObject({ ok: true });
    expect(storedFiles()).toHaveLength(4);
    expect(await db.select().from(unusedFiles)).toEqual([]);
  });
  it("while removing: the item is gone at once, and later uploads delete the files", async () => {
    const error = quiet();
    const admin = await seedUser({ role: "admin" });
    const [user, leaving] = [await signIn(), await seedUser()];
    await addPhoto(user.id, ready);
    for (let i = 0; i < 12; i++) await addPhoto(leaving.id, ready);
    const failing = vi.spyOn(storage(), "remove").mockRejectedValue(new Error("storage is down"));
    expect(await outcome(removeItemAction({}, form({ id: (await photosOf(user.id))[0].id })))).toMatchObject({ ok: true });
    expect(await deleteMember(admin.id, leaving.id)).toBe(true);
    expect(await db.select().from(portfolio)).toEqual([]);
    expect(await db.select().from(unusedFiles)).toHaveLength(13);
    expect(await upload()).toMatchObject({ ok: true });
    expect(storedFiles()).toHaveLength(28);
    failing.mockRestore();
    await upload();
    await upload();
    expect(storedFiles()).toHaveLength(6);
    expect(await db.select().from(unusedFiles)).toEqual([]);
    expect(error).toHaveBeenCalled();
  });
  it("files that keep failing stay due but do not hold up the others", async () => {
    quiet();
    const user = await seedUser();
    for (let i = 0; i < 13; i++) await addPhoto(user.id, ready);
    const ids = (await photosOf(user.id)).map((p) => p.id);
    const [stuck, fine] = [ids.slice(0, 10), ids.slice(10)];
    await db.delete(portfolio);
    // The ten that keep failing are the oldest, so they fill the whole first turn.
    await db.insert(unusedFiles).values([...stuck, ...fine].map((photoId, i) => ({ photoId, dueAt: new Date(Date.now() - 100_000 + i * 1000) })));
    const remove = storage().remove.bind(storage());
    vi.spyOn(storage(), "remove").mockImplementation(async (key) => {
      if (stuck.some((id) => key.startsWith(id))) throw new Error("storage is down");
      return remove(key);
    });
    const listed = async () => (await db.select().from(unusedFiles)).map((r) => r.photoId).sort();
    await cleanUpFiles();
    expect(await listed()).toEqual([...ids].sort());
    await cleanUpFiles();
    expect(await listed()).toEqual([...stuck].sort());
    expect(storedFiles()).toHaveLength(20);
    vi.restoreAllMocks();
    await cleanUpFiles();
    expect([storedFiles(), await listed()]).toEqual([[], []]);
  });
  it("a photo whose file is missing answers 404 and can be removed", async () => {
    const user = await signIn();
    await db.insert(portfolio).values({ userId: user.id, kind: "photo", width: 1, height: 1 });
    const [{ id }] = await photosOf(user.id);
    expect((await GET(new Request("http://x/"), { params: Promise.resolve({ id }) })).status).toBe(404);
    await outcome(removeItemAction({}, form({ id })));
    expect(await photosOf(user.id)).toEqual([]);
  });
});

describe("while an account changes", () => {
  const during = (change: () => Promise<unknown>) => {
    const put = storage().put.bind(storage());
    vi.spyOn(storage(), "put").mockImplementationOnce(async (key, data) => { await put(key, data); await change(); });
  };
  it("an upload that meets a deletion leaves no item, and its files go", async () => {
    const [admin, user] = [await seedUser({ role: "admin" }), await signIn()];
    during(() => deleteMember(admin.id, user.id));
    await expect(upload()).rejects.toThrow();
    expect(await db.select().from(portfolio)).toEqual([]);
    expect(await db.select().from(unusedFiles)).toHaveLength(1);
    await makeDue();
    await cleanUpFiles();
    expect(storedFiles()).toEqual([]);
  });
  it("an upload that meets a suspension is shown to nobody else", async () => {
    const [admin, user] = [await seedUser({ role: "admin" }), await signIn()];
    during(() => setStatus(admin.id, user.id, "suspended", "x"));
    await upload();
    const photos = await photosOf(user.id);
    expect(storedFiles()).toHaveLength(photos.length * 2);
    expect(await upload()).toEqual({ redirect: "/login" });
    await signIn();
    for (const { id } of photos) expect((await GET(new Request("http://x/"), { params: Promise.resolve({ id }) })).status).toBe(404);
  });
  it("deleting a member removes all files and leaves those of others", async () => {
    const [admin, user, other] = [await seedUser({ role: "admin" }), await seedUser(), await seedUser()];
    for (const u of [user, user, user, other]) await addPhoto(u.id, ready);
    expect(await deleteMember(admin.id, user.id)).toBe(true);
    const [kept] = await photosOf(other.id);
    expect(storedFiles()).toEqual([`${kept.id}-large.webp`, `${kept.id}-small.webp`]);
    expect(await db.select().from(unusedFiles)).toEqual([]);
  });
  it("deleting a member works while a photo of theirs is being removed", async () => {
    const [admin, user] = [await seedUser({ role: "admin" }), await seedUser()];
    await addPhoto(user.id, ready);
    const [{ id }] = await photosOf(user.id);
    // The same statements as removeItem(), held open at the moment that matters.
    const removal = new Client({ connectionString: process.env.DATABASE_URL });
    await removal.connect();
    await removal.query("begin");
    await removal.query("delete from portfolio where id = $1", [id]);
    await removal.query("insert into unused_files values ($1, now())", [id]);
    const deletion = deleteMember(admin.id, user.id).catch((e: Error) => String(e.cause ?? e));
    await new Promise((r) => setTimeout(r, 500));
    await removal.query("commit");
    await removal.end();
    expect(await deletion).toBe(true);
    expect(await db.select().from(users).where(eq(users.id, user.id))).toEqual([]);
  });
  it("removing a photo and deleting its owner at the same time both succeed", async () => {
    const admin = await seedUser({ role: "admin" });
    for (let i = 0; i < 20; i++) {
      const user = await seedUser();
      await addPhoto(user.id, ready);
      await addPhoto(user.id, ready);
      const [{ id }] = await photosOf(user.id);
      const work = [() => removeItem(user.id, id, admin.id), () => deleteMember(admin.id, user.id)];
      if (i % 2) work.reverse();
      const results = await Promise.allSettled(work.map((w) => w()));
      expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
      expect(await db.select().from(users).where(eq(users.id, user.id))).toEqual([]);
    }
    expect([storedFiles(), await db.select().from(unusedFiles), await db.select().from(portfolio)]).toEqual([[], [], []]);
  });
  it("removing the same photo twice at once and cleaning up at the same time does no harm", async () => {
    const user = await seedUser();
    for (let i = 0; i < 10; i++) {
      await addPhoto(user.id, ready);
      const [{ id }] = await photosOf(user.id);
      await Promise.all([removeItem(user.id, id), removeItem(user.id, id), cleanUpFiles(), cleanUpFiles()]);
    }
    expect([storedFiles(), await db.select().from(unusedFiles), await photosOf(user.id)]).toEqual([[], [], []]);
  });
});

it("stays quick with 500 members who have 20 photos and 10 videos each", { timeout: 60_000 }, async () => {
  await db.execute(`
    with u as (insert into users (mobile, password_hash, status) select (7000000000 + n)::text, 'x', 'approved' from generate_series(1, 500) n returning id, mobile),
    p as (insert into profiles (user_id, full_name, city_id) select id, 'Member ' || mobile, 1 from u),
    c as (insert into member_categories select id, 1 from u)
    insert into portfolio (user_id, kind, width, height, title, link)
    select id, (case when n <= 20 then 'photo' else 'video' end)::portfolio_kind, 1600, 1067, case when n > 20 then 'Video' end, case when n > 20 then 'https://www.youtube.com/watch?v=' || lpad(n::text, 11, 'a') end
    from u, generate_series(1, 30) n`);
  await db.execute("analyze users, profiles, member_categories, portfolio");
  const [{ id }] = await db.select({ id: users.id }).from(users).where(eq(users.mobile, "7000000250"));
  const work: Record<string, () => Promise<unknown>> = {
    portfolio: () => getPortfolio(id), member: () => getListedMember(id), search: () => searchMembers({ page: 3 }), bell: () => countNotifications(id), pending: () => listPending(id),
  };
  await getPortfolio(id);
  for (const [name, run] of Object.entries(work)) {
    const start = performance.now();
    await run();
    const ms = Math.round(performance.now() - start);
    console.log(`${name}: ${ms} ms`);
    expect([name, ms < 500]).toEqual([name, true]);
  }
  const { photos, videos } = await getPortfolio(id);
  expect([photos.length, videos.length]).toEqual([20, 10]);
});

it("files are written where they belong", async () => {
  mkdirSync(UPLOADS, { recursive: true });
  writeFileSync(path.join(UPLOADS, "probe.webp"), "x");
  expect(new TextDecoder().decode((await storage().get("probe.webp"))!)).toBe("x");
  await storage().remove("probe.webp");
  await storage().remove("probe.webp");
  expect(await storage().get("probe.webp")).toBeNull();
  expect(existsSync(path.join(UPLOADS, "probe.webp"))).toBe(false);
  expect(readFileSync("vitest.config.ts", "utf8")).toContain(".uploads-test");
});
