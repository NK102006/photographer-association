import { afterAll, beforeEach, vi } from "vitest";
import { cookieStore, newBrowser, request } from "./request";

// Only the parts of Next.js that need a live HTTP request are replaced.
vi.mock("next/headers", () => ({ cookies: async () => cookieStore, headers: async () => request.headers }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

beforeEach(newBrowser);
afterAll(async () => {
  const { pool } = await import("@/db");
  await pool.end();
});
