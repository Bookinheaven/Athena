import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import * as schema from "./schema/index.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../.env"), quiet: true });

export function getMigrationConnectionString(sourceEnv = process.env) {
  const directUrl = sourceEnv.DIRECT_URL?.trim();
  if (directUrl) return directUrl;
  const databaseUrl = sourceEnv.DATABASE_URL?.trim();
  if (databaseUrl) return databaseUrl;
  if (sourceEnv.NODE_ENV === "production") {
    throw new Error(
      "Migration configuration error: DIRECT_URL or DATABASE_URL is required in production."
    );
  }
  return "postgresql://postgres:postgres@localhost:5432/app_dev";
}

export async function runMigrations() {
  const connectionString = getMigrationConnectionString(process.env);
  const migrationPool = new pg.Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 10000,
  });

  try {
    const db = drizzle(migrationPool, { schema });
    console.log("Applying PostgreSQL migrations from db/migrations...");
    await migrate(db, {
      migrationsFolder: path.resolve(__dirname, "./migrations"),
    });
    console.log("Migrations applied successfully.");
  } finally {
    await migrationPool.end();
  }
}

// Execute if run directly from CLI (never called on serverless cold start)
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  try {
    await runMigrations();
    process.exit(0);
  } catch (err) {
    console.error("Migration failed:", err);
    process.exit(1);
  }
}
