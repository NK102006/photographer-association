import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { kpaPool?: Pool };

function createPool() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set. Run `npm run setup` first.");
  const created = new Pool({ connectionString, max: process.env.VERCEL ? 3 : 10 });
  // Without a listener, an idle connection that drops would be an uncaught exception.
  created.on("error", (error) => console.error("Idle database connection lost:", error.message));
  // The same while a connection is in use between two queries: the next query reports the failure.
  created.on("connect", (client) => client.on("error", () => {}));
  return created;
}

// Reused across hot reloads in development.
export const pool = (globalForDb.kpaPool ??= createPool());
export const db = drizzle(pool, { schema });

export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * A transaction that waits until no other one of this kind is running. Everything that touches a
 * member's account, calendar or bookings together uses it: such changes reach across many rows in
 * different orders, and row locks alone led to deadlocks. Each takes a few milliseconds, so for an
 * association of this size waiting in line is not noticeable.
 *
 * The limits (in milliseconds) keep one stuck change from stopping the portal: those waiting give
 * up with an error and release their connection, and the database ends the stuck one itself.
 */
export function inTurn<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', '4000', true), set_config('statement_timeout', '10000', true),
      set_config('idle_in_transaction_session_timeout', '10000', true)`);
    await tx.execute(sql`select pg_advisory_xact_lock(740100)`);
    return work(tx);
  });
}

/** True when a write failed because a unique value already exists. */
export function isUniqueViolation(error: unknown): boolean {
  for (let e = error; e instanceof Error; e = e.cause) {
    if ((e as { code?: string }).code === "23505") return true;
  }
  return false;
}
