import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vitest/config";

if (existsSync(".env")) process.loadEnvFile(".env");
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is not set. Run `npm run setup` first.");

export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"],
    setupFiles: ["tests/support/setup.ts"],
    // Tests must never touch the development database.
    env: { DATABASE_URL: testUrl, STORAGE_DIR: ".uploads-test", S3_BUCKET: "" },
    // Test files share one database.
    fileParallelism: false,
  },
});
