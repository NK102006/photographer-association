import {
  bigserial, boolean, customType, date, index, integer, pgEnum, pgTable, primaryKey, serial,
  text, timestamp, uniqueIndex, uuid, varchar,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });
const at = (name: string) => timestamp(name, { withTimezone: true });

export const userRole = pgEnum("user_role", ["member", "admin"]);
export const userStatus = pgEnum("user_status", ["pending", "approved", "rejected", "suspended"]);

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** The member's WhatsApp number: ten digits, without +91. Also used for calls and as the login name. */
    mobile: varchar("mobile", { length: 10 }).notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    role: userRole("role").notNull().default("member"),
    status: userStatus("status").notNull().default("pending"),
    /** Shown to the member when an admin rejects or suspends them. */
    statusReason: varchar("status_reason", { length: 300 }),
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** Set together with mustChangePassword. After this moment the temporary password is useless. */
    temporaryPasswordExpiresAt: at("temporary_password_expires_at"),
    /** Posts created after this moment count as new in the bell. */
    notificationsSeenAt: at("notifications_seen_at"),
    /** When the member agreed to share contact details with approved members. */
    consentAt: at("consent_at"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("users_status_created_idx").on(t.status, t.createdAt)],
);

export const cities = pgTable("cities", {
  id: serial("id").primaryKey(),
  nameEn: varchar("name_en", { length: 60 }).notNull().unique(),
  nameGu: varchar("name_gu", { length: 60 }).notNull(),
  active: boolean("active").notNull().default(true),
});

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  nameEn: varchar("name_en", { length: 60 }).notNull().unique(),
  nameGu: varchar("name_gu", { length: 60 }).notNull(),
  active: boolean("active").notNull().default(true),
});

export const profiles = pgTable("profiles", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  fullName: varchar("full_name", { length: 80 }).notNull(),
  email: varchar("email", { length: 120 }),
  instagram: varchar("instagram", { length: 200 }),
  facebook: varchar("facebook", { length: 200 }),
  cityId: integer("city_id").references(() => cities.id),
  area: varchar("area", { length: 80 }),
  experienceYears: integer("experience_years"),
  bio: varchar("bio", { length: 600 }),
  software: text("software").array().notNull().default([]),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

/** Profile photos are resized to a few tens of KB, so they live in the database. */
export const profilePhotos = pgTable("profile_photos", {
  userId: uuid("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  data: bytea("data").notNull(),
  updatedAt: at("updated_at").notNull().defaultNow(),
});

export const memberCategories = pgTable(
  "member_categories",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    categoryId: integer("category_id").notNull().references(() => categories.id),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.categoryId] }),
    index("member_categories_category_idx").on(t.categoryId),
  ],
);

export const equipmentKind = pgEnum("equipment_kind", [
  "camera", "lens", "drone", "gimbal", "light", "audio", "other",
]);

export const equipment = pgTable(
  "equipment",
  {
    id: serial("id").primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: equipmentKind("kind").notNull(),
    brand: varchar("brand", { length: 40 }).notNull(),
    model: varchar("model", { length: 80 }).notNull(),
  },
  (t) => [
    uniqueIndex("equipment_unique_item").on(t.userId, t.kind, sql`lower(${t.brand})`, sql`lower(${t.model})`),
  ],
);

export const portfolioKind = pgEnum("portfolio_kind", ["photo", "video"]);

/** Photo files are kept outside the database, see src/lib/storage.ts. Videos are only links. */
export const portfolio = pgTable(
  "portfolio",
  {
    /** Also the name of a photo's files. */
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    kind: portfolioKind("kind").notNull(),
    /** Photos only: size of the large version, so pages can reserve the space. */
    width: integer("width"),
    height: integer("height"),
    /** Videos only. */
    title: varchar("title", { length: 80 }),
    link: varchar("link", { length: 200 }),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("portfolio_user_idx").on(t.userId, t.createdAt),
    uniqueIndex("portfolio_unique_link").on(t.userId, t.link),
  ],
);

/**
 * Photo files that must go. A photo is listed here before its files are written and before its row
 * is deleted, so no file can be forgotten when something fails halfway.
 */
export const unusedFiles = pgTable("unused_files", {
  photoId: uuid("photo_id").primaryKey(),
  dueAt: at("due_at").notNull(),
});

export const dayStatus = pgEnum("day_status", ["available", "booked"]);

/** One row per marked day. A day without a row is "not specified". */
export const calendarDays = pgTable(
  "calendar_days",
  {
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    day: date("day", { mode: "string" }).notNull(),
    status: dayStatus("status").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.day] }), index("calendar_days_day_idx").on(t.day)],
);

/** "Filled" and "past" are worked out when reading, so they can never be out of date. */
export const requirementStatus = pgEnum("requirement_status", ["open", "cancelled", "removed"]);

export const requirements = pgTable(
  "requirements",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    posterId: uuid("poster_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Never changes after posting, because people confirm for this date. */
    day: date("day", { mode: "string" }).notNull(),
    categoryId: integer("category_id").notNull().references(() => categories.id),
    cityId: integer("city_id").notNull().references(() => cities.id),
    area: varchar("area", { length: 80 }),
    peopleNeeded: integer("people_needed").notNull(),
    note: varchar("note", { length: 600 }),
    status: requirementStatus("status").notNull().default("open"),
    createdAt: at("created_at").notNull().defaultNow(),
  },
  (t) => [index("requirements_day_idx").on(t.day), index("requirements_poster_idx").on(t.posterId)],
);

/**
 * interested: the member offered. selected: the poster chose or invited them and waits for a reply.
 * confirmed: the member accepted. declined: the member said no. not_selected: the poster said no.
 */
export const bookingStatus = pgEnum("booking_status", [
  "interested", "selected", "confirmed", "declined", "not_selected", "cancelled",
]);

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    requirementId: uuid("requirement_id").notNull().references(() => requirements.id, { onDelete: "cascade" }),
    memberId: uuid("member_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    /** Copy of the requirement's day, needed for the index that prevents double booking. */
    day: date("day", { mode: "string" }).notNull(),
    status: bookingStatus("status").notNull(),
    /** Who made the last change. The other side is the one to be notified. */
    byPoster: boolean("by_poster").notNull(),
    seen: boolean("seen").notNull().default(false),
    updatedAt: at("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("bookings_once_per_requirement").on(t.requirementId, t.memberId),
    uniqueIndex("bookings_one_confirmed_per_day").on(t.memberId, t.day).where(sql`${t.status} = 'confirmed'`),
  ],
);

export const sessions = pgTable(
  "sessions",
  {
    /** SHA-256 of the cookie value, so a leaked table cannot be used to log in. */
    tokenHash: varchar("token_hash", { length: 64 }).primaryKey(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    expiresAt: at("expires_at").notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

export const rateLimits = pgTable("rate_limits", {
  key: varchar("key", { length: 160 }).primaryKey(),
  count: integer("count").notNull(),
  resetAt: at("reset_at").notNull(),
});

export const auditLog = pgTable("audit_log", {
  id: bigserial("id", { mode: "number" }).primaryKey(),
  actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
  /** No foreign key: the entry must survive deletion of the member. */
  targetId: uuid("target_id"),
  action: varchar("action", { length: 60 }).notNull(),
  detail: varchar("detail", { length: 200 }),
  createdAt: at("created_at").notNull().defaultNow(),
});
