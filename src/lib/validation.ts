import { z } from "zod";
import { equipmentKind } from "@/db/schema";
import { isOpenDay } from "./calendar";
import { normalizeMobile } from "./mobile";
import type { MessageKey } from "./dictionary";

const m = (key: MessageKey) => key;

export const SOFTWARE = [
  "Lightroom", "Photoshop", "Premiere Pro", "DaVinci Resolve", "Final Cut Pro",
  "After Effects", "Edius", "Album software",
] as const;

/** Removes control characters, which PostgreSQL rejects or which break layouts. */
const clean = (value: string, multiline = false) => {
  const text = value.replace(/\r\n?/g, "\n").normalize("NFC");
  return multiline
    ? text.replace(/[\u0000-\u0009\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim()
    : text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").replace(/ +/g, " ").trim();
};

const line = (max: number) =>
  // The first limit is only there to refuse huge input before any work is done on it.
  z.string({ error: m("err_invalid") }).max(5000, m("err_too_long")).transform((v) => clean(v)).pipe(z.string().max(max, m("err_too_long")));
const requiredLine = (max: number) =>
  line(max).pipe(z.string().min(1, m("err_required")));
const emptyToNull = (v: string) => (v === "" ? null : v);

export { normalizeMobile };

export const mobileSchema = z.string({ error: m("err_mobile") }).max(30, m("err_mobile")).transform((v, ctx) => {
  const mobile = normalizeMobile(v);
  if (mobile) return mobile;
  ctx.addIssue({ code: "custom", message: m("err_mobile") });
  return z.NEVER;
});

const INSTAGRAM_HOSTS = ["instagram.com"];
const FACEBOOK_HOSTS = ["facebook.com", "fb.com"];
const SOCIAL_HOSTS = [...INSTAGRAM_HOSTS, ...FACEBOOK_HOSTS];

const bareHost = (host: string) => host.toLowerCase().replace(/^(www|m|web)\./, "");

/** Turns a username or link into a canonical https link on the given site, or null. */
function socialLink(value: string, hosts: string[], base: string, handle: RegExp): string | null {
  const text = value.replace(/^@/, "");
  const siteOnly = SOCIAL_HOSTS.includes(bareHost(text));
  if (handle.test(text) && /^\w/.test(text) && !/\.\.|\.$/.test(text) && !siteOnly) return base + text;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
  } catch {
    return null;
  }
  const host = bareHost(url.hostname);
  if (!hosts.includes(host) || url.username || url.password || url.port) return null;
  const path = url.pathname.replace(/\/+$/, "");
  if (path === "/profile.php") {
    const id = url.searchParams.get("id") ?? "";
    return /^\d{1,20}$/.test(id) ? `${base}profile.php?id=${id}` : null;
  }
  return /^(\/[\w.%-]+){1,4}$/.test(path) ? base + path.slice(1) : null;
}

const social = (hosts: string[], base: string, handle: RegExp, error: MessageKey) =>
  line(200).transform((v, ctx) => {
    if (v === "") return null;
    const link = socialLink(v, hosts, base, handle);
    if (link && link.length <= 200) return link;
    ctx.addIssue({ code: "custom", message: error });
    return z.NEVER;
  });

/** The canonical link of one YouTube or Instagram video, without tracking parts, or null. */
export function videoLink(value: string): string | null {
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.username || url.password || url.port) return null;
  const host = bareHost(url.hostname);
  if (host === "youtube.com" || host === "music.youtube.com" || host === "youtu.be") {
    const id = host === "youtu.be" ? url.pathname.slice(1).replace(/\/$/, "")
      : url.pathname === "/watch" ? url.searchParams.get("v")
      : /^\/(?:shorts|live|embed)\/([^/]+)\/?$/.exec(url.pathname)?.[1];
    return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null;
  }
  if (host === "instagram.com") {
    // A share link has its own id, and only Instagram knows which post it leads to.
    const shared = /^\/share\/(p|reel)\/([\w-]{5,40})\/?$/.exec(url.pathname);
    if (shared) return `https://www.instagram.com/share/${shared[1]}/${shared[2]}/`;
    const post = /^\/(?!share\/)(?:[\w.]{1,30}\/)?(p|reels?|tv)\/([\w-]{5,40})\/?$/.exec(url.pathname);
    return post && `https://www.instagram.com/${post[1] === "reels" ? "reel" : post[1]}/${post[2]}/`;
  }
  return null;
}

export const videoSchema = z.object({
  title: requiredLine(80),
  link: line(500).transform((v, ctx) => {
    const link = videoLink(v);
    if (link) return link;
    ctx.addIssue({ code: "custom", message: m("err_video") });
    return z.NEVER;
  }),
});

const profileFields = {
  fullName: requiredLine(80).pipe(z.string().min(2, m("err_required"))),
  email: line(120).pipe(
    z.union([z.literal("").transform(() => null), z.email().transform((v) => v.toLowerCase())], {
      error: m("err_email"),
    }),
  ),
  cityId: z.coerce.number({ error: m("err_city") }).int(m("err_city")).min(1, m("err_city")).max(2147483647, m("err_city")),
  categoryIds: z.array(z.coerce.number({ error: m("err_category") }).int(m("err_category")).min(1, m("err_category")).max(2147483647, m("err_category")))
    .min(1, m("err_category")).max(50, m("err_category"))
    .transform((ids) => [...new Set(ids)]),
};

export const profileSchema = z.object({
  ...profileFields,
  instagram: social(INSTAGRAM_HOSTS, "https://www.instagram.com/", /^[\w.]{1,30}$/, "err_instagram"),
  facebook: social(FACEBOOK_HOSTS, "https://www.facebook.com/", /^[A-Za-z0-9.]{1,50}$/, "err_facebook"),
  area: line(80).transform(emptyToNull),
  experienceYears: z.string({ error: m("err_experience") }).trim()
    .regex(/^\d{0,2}$/, m("err_experience"))
    .transform((v) => (v === "" ? null : Number(v)))
    .refine((v) => v === null || v <= 70, m("err_experience")),
  bio: z.string({ error: m("err_invalid") }).max(5000, m("err_too_long")).transform((v) => clean(v, true))
    .pipe(z.string().max(600, m("err_too_long"))).transform(emptyToNull),
  // The raw size is capped first, so a huge list is refused before any work is done on it.
  software: z.array(z.string({ error: m("err_software") }).max(200, m("err_software"))).max(60, m("err_software"))
    .transform((names) => [...new Set(names.map((n) => clean(n)).filter(Boolean))])
    .pipe(z.array(z.string().max(40, m("err_software"))).max(20, m("err_software"))),
});
export type ProfileInput = z.output<typeof profileSchema>;

export const passwordSchema = z.string({ error: m("err_required") })
  .min(8, m("err_password_short")).max(128, m("err_too_long"));

export const registerSchema = z.object({
  ...profileFields,
  mobile: mobileSchema,
  password: passwordSchema,
  passwordConfirm: z.string({ error: m("err_required") }),
  consent: z.literal("on", { error: m("err_consent") }),
}).superRefine((v, ctx) => {
  if (v.password !== v.passwordConfirm) {
    ctx.addIssue({ code: "custom", path: ["passwordConfirm"], message: m("err_password_match") });
  }
  // Other members see this number, so it would be the first thing to try.
  if (normalizeMobile(v.password) === v.mobile) {
    ctx.addIssue({ code: "custom", path: ["password"], message: m("err_password_own") });
  }
});
export type RegisterInput = z.output<typeof registerSchema>;

export const loginSchema = z.object({
  mobile: mobileSchema,
  password: z.string({ error: m("err_required") }).min(1, m("err_required")).max(128, m("err_login")),
});

export const changePasswordSchema = z.object({
  current: z.string({ error: m("err_required") }).min(1, m("err_required")).max(128, m("err_password_current")),
  password: passwordSchema,
  passwordConfirm: z.string({ error: m("err_required") }),
}).superRefine((v, ctx) => {
  if (v.password !== v.passwordConfirm) {
    ctx.addIssue({ code: "custom", path: ["passwordConfirm"], message: m("err_password_match") });
  }
  if (v.password === v.current) {
    ctx.addIssue({ code: "custom", path: ["password"], message: m("err_password_same") });
  }
});

export const idSchema = z.uuid();
export const reasonSchema = line(300).transform(emptyToNull);
export const listItemSchema = z.object({ nameEn: requiredLine(60), nameGu: requiredLine(60) });

/** Reads only the known profile fields, so extra form fields can never reach the database. */
export function readProfileForm(form: FormData) {
  const text = (name: string) => form.get(name) ?? "";
  return {
    fullName: text("fullName"),
    email: text("email"),
    cityId: text("cityId"),
    categoryIds: form.getAll("categoryIds").slice(0, 60),
    instagram: text("instagram"),
    facebook: text("facebook"),
    area: text("area"),
    experienceYears: text("experienceYears"),
    bio: text("bio"),
    software: [...form.getAll("software").slice(0, 60), ...String(text("softwareOther")).slice(0, 5000).split(",", 100)],
  };
}

export const CAMERA_BRANDS = ["Sony", "Nikon", "Canon"] as const;
export const OTHER_BRAND = "other";

/** `brand` is a listed name, or "other" with the real name in `brandOther`. */
export const equipmentSchema = z.object({
  kind: z.enum(equipmentKind.enumValues, { error: m("err_required") }),
  brand: z.enum([...CAMERA_BRANDS, OTHER_BRAND], { error: m("err_required") }),
  brandOther: line(40),
  model: requiredLine(80),
}).superRefine((v, ctx) => {
  if (v.brand === OTHER_BRAND && !v.brandOther) {
    ctx.addIssue({ code: "custom", path: ["brandOther"], message: m("err_required") });
  }
}).transform(({ kind, brand, brandOther, model }) => {
  const typed = CAMERA_BRANDS.find((b) => b.toLowerCase() === brandOther.toLowerCase()) ?? brandOther;
  return { kind, brand: brand === OTHER_BRAND ? typed : brand, model };
});
export type EquipmentInput = z.output<typeof equipmentSchema>;

export const rowIdSchema = z.coerce.number().int().min(1).max(2147483647);

/** A real calendar date that members can mark or search: today up to one year ahead. */
export const daySchema = z.iso.date().refine(isOpenDay);
export const markDaysSchema = z.object({
  days: z.array(daySchema).min(1).max(370).transform((days) => [...new Set(days)]),
  status: z.enum(["available", "booked", "clear"]),
});

export const MAX_SEARCH_WORDS = 10;
/** Each different word costs a comparison per item, so their number is limited. */
export const searchWords = (text: string) => [...new Set(text.toLowerCase().split(/\s+/).filter(Boolean))];

export const requirementSchema = z.object({
  day: z.string({ error: m("err_days") }).refine((v) => daySchema.safeParse(v).success, m("err_days")),
  categoryId: z.coerce.number({ error: m("err_required") }).int(m("err_required")).min(1, m("err_required")).max(2147483647, m("err_required")),
  cityId: profileFields.cityId,
  area: line(80).transform(emptyToNull),
  peopleNeeded: z.string({ error: m("err_people") }).trim().regex(/^\d{1,2}$/, m("err_people")).transform(Number)
    .refine((v) => v >= 1 && v <= 20, m("err_people")),
  note: z.string({ error: m("err_invalid") }).max(5000, m("err_too_long")).transform((v) => clean(v, true))
    .pipe(z.string().max(600, m("err_too_long"))).transform(emptyToNull),
});
export type RequirementInput = z.output<typeof requirementSchema>;

/** The only pages a login may continue to. Anything else could send people to a foreign site. */
export const safeNext = (value: unknown) =>
  typeof value === "string" && /^\/requirements\/[0-9a-f-]{36}$/.test(value) ? value : null;
