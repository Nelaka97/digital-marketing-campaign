/** npm run import -- data/leads.json   Adds new leads; ones already imported are left alone. */
import { readFile } from "node:fs/promises";
import { z } from "zod";
try { process.loadEnvFile(); } catch {}
const { client, db } = await import("../db");
const { leads } = await import("../db/schema");
const { SITE_STATUSES } = await import("../lib/constants");

const s = z.string().nullable().default(null);
const Row = z.object({
  source: z.string(), sourceId: z.string(), sourceDate: s, name: z.string().min(1), category: s, city: s, address: s,
  lat: z.number().nullable().default(null), lng: z.number().nullable().default(null),
  phone: s, email: s, website: s, facebook: s, siteStatus: z.enum(SITE_STATUSES).default("unchecked"),
  findings: z.array(z.string()).default([]), siteCheckedAt: z.coerce.date().nullable().default(null),
});
const file = process.argv[2] ?? "data/leads.json";
const rows = z.array(Row).parse(JSON.parse(await readFile(file, "utf8")));
const added = rows.length ? await db.insert(leads).values(rows).onConflictDoNothing({ target: leads.sourceId }).returning({ id: leads.id }) : [];
console.log(`${added.length} added, ${rows.length - added.length} already there`);
await client.end();
