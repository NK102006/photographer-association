import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull, lt, ne, or } from "drizzle-orm";
import { cookies } from "next/headers";
import { cache } from "react";
import { db } from "@/db";
import { profiles, rateLimits, sessions, users } from "@/db/schema";

const DAYS = 14;
const secure = process.env.NODE_ENV === "production";
// The __Host- prefix makes browsers refuse the cookie unless it is Secure and bound to this host.
export const SESSION_COOKIE = secure ? "__Host-session" : "session";

/**
 * Readable by the page, unlike the session: whose login this browser holds now. It grants nothing.
 * AccountWatch uses it to notice that another tab logged in as somebody else.
 */
const ACCOUNT_COOKIE = "account";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(userId: string) {
  const jar = await cookies();
  // One browser holds one login, so the one it replaces must not stay valid unseen.
  const replaced = jar.get(SESSION_COOKIE)?.value;
  if (replaced) await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(replaced)));
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + DAYS * 86_400_000);
  await db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt });
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true, secure, sameSite: "lax", path: "/", expires: expiresAt,
  });
  jar.set(ACCOUNT_COOKIE, userId, { secure, sameSite: "lax", path: "/", expires: expiresAt });
  // Logins are infrequent enough to double as the clean-up job.
  const now = new Date();
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
  await db.delete(rateLimits).where(lt(rateLimits.resetAt, now));
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token)));
  jar.set(SESSION_COOKIE, "", { httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 0 });
  jar.set(ACCOUNT_COOKIE, "", { secure, sameSite: "lax", path: "/", maxAge: 0 });
}

/** The logged-in user, read from the database once per request so status changes apply at once. */
export const getCurrentUser = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const [user] = await db
    .select({
      id: users.id,
      mobile: users.mobile,
      role: users.role,
      status: users.status,
      statusReason: users.statusReason,
      mustChangePassword: users.mustChangePassword,
      fullName: profiles.fullName,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .innerJoin(profiles, eq(profiles.userId, users.id))
    .where(and(
      eq(sessions.tokenHash, hashToken(token)),
      gt(sessions.expiresAt, new Date()),
      ne(users.status, "suspended"),
      or(isNull(users.temporaryPasswordExpiresAt), gt(users.temporaryPasswordExpiresAt, new Date())),
    ));
  return user ?? null;
});

export type CurrentUser = NonNullable<Awaited<ReturnType<typeof getCurrentUser>>>;
