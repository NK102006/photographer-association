import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

if (existsSync(".env")) process.loadEnvFile(".env");
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error("TEST_DATABASE_URL is not set. Run `npm run setup` first.");
// Used by the test helpers and, below, by the server. Browser tests must never touch the development database.
process.env.DATABASE_URL = testUrl;
process.env.STORAGE_DIR = ".uploads-test";
process.env.S3_BUCKET = "";

const PORT = 3100;

export default defineConfig({
  testDir: "e2e",
  // All tests share one database.
  workers: 1,
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Uses the installed Microsoft Edge. Set PW_CHANNEL=chrome to use Chrome.
    channel: process.env.PW_CHANNEL ?? "msedge",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npm run build && npx next start -H localhost -p ${PORT}`,
    url: `http://localhost:${PORT}/login`,
    env: { DATABASE_URL: testUrl, TRUST_PROXY: "false", STORAGE_DIR: ".uploads-test", S3_BUCKET: "" },
    timeout: 240_000,
    reuseExistingServer: false,
  },
});
