import { existsSync } from "node:fs";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client } from "pg";

if (existsSync(".env")) process.loadEnvFile(".env");

async function main() {
  const urls = [process.env.DATABASE_URL, process.env.TEST_DATABASE_URL].filter(Boolean);
  if (!urls.length) throw new Error("DATABASE_URL is not set.");
  for (const connectionString of urls) {
    const client = new Client({ connectionString });
    await client.connect();
    await migrate(drizzle(client), { migrationsFolder: "drizzle" });
    console.log(`Database "${client.database}" is up to date.`);
    await client.end();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
