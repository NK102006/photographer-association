import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";

/** A small stand-in for a bucket on this computer. `answers` holds statuses to give first. */
const files = new Map<string, Buffer>();
const requests: { method: string; url: string; auth?: string; type?: string }[] = [];
let answers: number[] = [];
let server: Server;

beforeAll(async () => {
  server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (c) => chunks.push(c)).on("end", () => {
      const { method = "", url = "", headers } = request;
      requests.push({ method, url, auth: headers.authorization, type: headers["content-type"] });
      const forced = answers.shift();
      if (forced) return void response.writeHead(forced).end();
      if (method === "PUT") files.set(url, Buffer.concat(chunks));
      const found = files.get(url);
      if (method === "DELETE") { files.delete(url); return void response.writeHead(204).end(); }
      response.writeHead(found ? 200 : 404).end(method === "GET" ? found : undefined);
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
});
afterAll(() => new Promise((r) => server.close(r)));
beforeEach(() => {
  files.clear(); requests.length = 0; answers = [];
  vi.resetModules();
  vi.stubEnv("S3_BUCKET", "test-bucket");
  vi.stubEnv("S3_ENDPOINT", `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  vi.stubEnv("S3_ACCESS_KEY_ID", "key");
  vi.stubEnv("S3_SECRET_ACCESS_KEY", "very-secret");
});
afterEach(() => { vi.unstubAllEnvs(); });
const open = async () => (await import("@/lib/storage")).storage();

it("stores, reads and removes with signed requests that never carry the secret", async () => {
  const storage = await open();
  await storage.put("a-large.webp", Buffer.from([1, 2, 255]));
  expect(files.get("/test-bucket/a-large.webp")).toEqual(Buffer.from([1, 2, 255]));
  expect(Buffer.from((await storage.get("a-large.webp"))!)).toEqual(Buffer.from([1, 2, 255]));
  await storage.remove("a-large.webp");
  await storage.remove("a-large.webp");
  expect(await storage.get("a-large.webp")).toBeNull();
  expect(requests[0]).toMatchObject({ method: "PUT", type: "image/webp" });
  for (const r of requests) expect(r.auth).toMatch(/^AWS4-HMAC-SHA256 Credential=key\//);
  expect(JSON.stringify(requests)).not.toContain("very-secret");
});
it("tries again after a short failure and reports a lasting one", async () => {
  const storage = await open();
  answers = [500];
  await storage.put("b.webp", Buffer.from("b"));
  expect(files.size).toBe(1);
  answers = Array(10).fill(503);
  await expect(storage.get("b.webp")).rejects.toThrow("503");
  answers = Array(10).fill(403);
  await expect(storage.remove("b.webp")).rejects.toThrow("403");
  answers = [404];
  await expect(storage.put("c.webp", Buffer.from("c"))).rejects.toThrow("no such bucket");
});
it("says which setting is missing, and does not fall back to a folder on Vercel", async () => {
  vi.stubEnv("S3_SECRET_ACCESS_KEY", "");
  await expect(open()).rejects.toThrow("S3_SECRET_ACCESS_KEY is not set");
  vi.resetModules();
  vi.stubEnv("S3_BUCKET", "");
  vi.stubEnv("VERCEL", "1");
  await expect(open()).rejects.toThrow("S3_BUCKET is not set");
});
