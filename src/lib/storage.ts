import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { AwsClient } from "aws4fetch";

/**
 * Keeps the portfolio photos: in S3-compatible storage (Cloudflare R2, Amazon S3) when S3_BUCKET is
 * set, otherwise in a folder of this computer. Neither is public; the website checks access first.
 */
type Storage = {
  put(key: string, data: Buffer): Promise<void>;
  /** Null when there is no such file. */
  get(key: string): Promise<Uint8Array<ArrayBuffer> | null>;
  /** Also succeeds when the file is already gone. */
  remove(key: string): Promise<void>;
};

const missing = (error: unknown) => (error as { code?: string }).code === "ENOENT";

function folder(): Storage {
  const root = path.resolve(/* turbopackIgnore: true */ process.env.STORAGE_DIR || ".uploads");
  const file = (key: string) => path.join(/* turbopackIgnore: true */ root, key);
  return {
    async put(key, data) {
      await mkdir(root, { recursive: true });
      await writeFile(file(key), data);
    },
    async get(key) {
      try {
        return new Uint8Array(await readFile(file(key)));
      } catch (error) {
        if (missing(error)) return null;
        throw error;
      }
    },
    remove: (key) => rm(file(key), { force: true }),
  };
}

function bucket(name: string): Storage {
  const setting = (key: string) => {
    const value = process.env[key];
    if (!value) throw new Error(`${key} is not set, but S3_BUCKET is.`);
    return value;
  };
  const client = new AwsClient({
    accessKeyId: setting("S3_ACCESS_KEY_ID"), secretAccessKey: setting("S3_SECRET_ACCESS_KEY"),
    service: "s3", region: process.env.S3_REGION || "auto", retries: 2,
  });
  const base = `${setting("S3_ENDPOINT").replace(/\/+$/, "")}/${name}/`;
  const send = async (method: string, key: string, body?: Buffer) => {
    const response = await client.fetch(base + key, {
      method, body: body && new Uint8Array(body), signal: AbortSignal.timeout(15_000),
      headers: body && { "Content-Type": "image/webp" },
    });
    if (!response.ok && response.status !== 404) {
      throw new Error(`Photo storage answered ${response.status} to ${method}.`);
    }
    return response;
  };
  return {
    async put(key, data) {
      if (!(await send("PUT", key, data)).ok) throw new Error("Photo storage: there is no such bucket.");
    },
    async get(key) {
      const response = await send("GET", key);
      return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
    },
    async remove(key) {
      await send("DELETE", key);
    },
  };
}

let current: Storage | undefined;

export function storage(): Storage {
  if (current) return current;
  const name = process.env.S3_BUCKET;
  // Files written on Vercel disappear, so a missing setting must not go unnoticed there.
  if (!name && process.env.VERCEL) throw new Error("S3_BUCKET is not set. Vercel cannot keep photos itself.");
  return (current = name ? bucket(name) : folder());
}
