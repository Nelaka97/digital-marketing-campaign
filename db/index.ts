import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

const g = globalThis as unknown as { sql?: ReturnType<typeof postgres> };
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.");
export const client = (g.sql ??= postgres(process.env.DATABASE_URL, { max: 5 }));
export const db = drizzle(client, { schema });
