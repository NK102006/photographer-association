import { isIPv4, isIPv6 } from "node:net";
import { and, eq, gt, sql } from "drizzle-orm";
import { headers } from "next/headers";
import { db } from "@/db";
import { rateLimits } from "@/db/schema";

export type Limit = { key: string; max: number; minutes: number };

/**
 * Counts one attempt against each limit in order and stops at the first one that is used up.
 * Put the narrowest source first: attempts it blocks must not use up a limit shared with others,
 * or one visitor could lock somebody else out.
 */
export async function consume(limits: Limit[]): Promise<boolean> {
  return (await attempt(limits)) === "ok";
}

/** Like consume(), but tells the first refusal in a period apart, so it can be logged once. */
export async function attempt(limits: Limit[]): Promise<"ok" | "first-refusal" | "refused"> {
  for (const { key, max, minutes } of limits) {
    const resetAt = sql`now() + make_interval(mins => ${minutes})`;
    const [row] = await db
      .insert(rateLimits)
      .values({ key, count: 1, resetAt })
      .onConflictDoUpdate({
        target: rateLimits.key,
        set: {
          count: sql`case when ${rateLimits.resetAt} < now() then 1 else ${rateLimits.count} + 1 end`,
          resetAt: sql`case when ${rateLimits.resetAt} < now() then ${resetAt} else ${rateLimits.resetAt} end`,
        },
      })
      .returning({ count: rateLimits.count });
    if (row.count > max) return row.count === max + 1 ? "first-refusal" : "refused";
  }
  return "ok";
}

/** True when consume() has already counted `max` attempts. Does not count one itself. */
export async function isUsedUp({ key, max }: Limit): Promise<boolean> {
  const [row] = await db.select({ count: rateLimits.count }).from(rateLimits)
    .where(and(eq(rateLimits.key, key), gt(rateLimits.resetAt, sql`now()`)));
  return !!row && row.count >= max;
}

/**
 * The visitor's address, or null when it cannot be trusted. X-Forwarded-For can be forged unless
 * a proxy we control sets it, and such a proxy appends the real address as the last entry.
 */
export async function clientIp(): Promise<string | null> {
  if (!process.env.VERCEL && process.env.TRUST_PROXY !== "true") return null;
  const last = (await headers()).get("x-forwarded-for")?.split(",").at(-1)?.trim();
  return last ? networkOf(last) : null;
}

/** One IPv6 customer controls a whole /64 network, so all its addresses count as one. */
export function networkOf(address: string): string {
  if (isIPv4(address)) return address;
  if (!isIPv6(address)) return "invalid";
  const plain = address.split("%")[0].toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(plain);
  if (mapped) return mapped[1];
  const [head, tail] = plain.split("::");
  const groups = head ? head.split(":") : [];
  if (tail !== undefined) {
    // An embedded IPv4 part takes the room of two groups.
    const rest = tail ? tail.split(":") : [];
    const length = rest.length + (tail.includes(".") ? 1 : 0);
    groups.push(...Array<string>(Math.max(0, 8 - groups.length - length)).fill("0"), ...rest);
  }
  return groups.slice(0, 4).map((g) => parseInt(g, 16).toString(16)).join(":") + "::/64";
}

/** Without a trusted address all visitors share one bucket, so it gets ten times the room. */
export function ipLimit(action: string, ip: string | null, max: number, minutes: number): Limit {
  return { key: `${action}:ip:${ip ?? "shared"}`, max: ip ? max : max * 10, minutes };
}
