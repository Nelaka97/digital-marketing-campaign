/** npm run import -- data/riga.json [data/liepaja.json ...]
 *  Adds new leads. A business that is already there, under any of its source ids, keeps its stage, notes, website and verdict,
 *  and only gets details that it was missing. */
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { z } from "zod";
try { process.loadEnvFile(); } catch {}
const { client, db } = await import("../db");
const { leads } = await import("../db/schema");
const { SITE_STATUSES } = await import("../lib/constants");

const s = z.string().nullable().default(null);
const n = z.number().nullable().default(null);
const Row = z.object({
  source: z.string(), sourceId: z.string(), aliases: z.array(z.string()).default([]), sourceDate: s, confidence: n, name: z.string().min(1), sector: s, category: s, city: s, address: s,
  lat: n, lng: n, phone: s, email: s, website: s, websiteGuessed: z.boolean().default(false), facebook: s, branches: z.number().int().default(1),
  siteStatus: z.enum(SITE_STATUSES).default("unchecked"), findings: z.array(z.string()).default([]), siteCheckedAt: z.coerce.date().nullable().default(null),
});
const files = process.argv.slice(2);
if (!files.length) throw new Error("Name at least one file, such as data/riga.json");
for (const file of files) {
  const rows = z.array(Row).parse(JSON.parse(await readFile(file, "utf8")));
  await db.transaction(async (tx) => {
    const known = new Map<string, number>();
    for (const l of await tx.select({ id: leads.id, sourceId: leads.sourceId, aliases: leads.aliases }).from(leads))
      for (const k of [l.sourceId, ...l.aliases]) if (k) known.set(k, l.id);
    const fresh: typeof rows = [];
    let there = 0;
    for (const r of rows) {
      const ids = [r.sourceId, ...r.aliases];
      const mine = [...new Set(ids.flatMap((k) => known.get(k) ?? []))];
      if (!mine.length) { fresh.push(r); continue; }
      there++;
      const keep = (c: typeof leads.phone | typeof leads.email | typeof leads.facebook | typeof leads.sector, v: string | null) => sql`coalesce(${c}, ${v})`;
      // Two leads that turn out to be one business both stay, because either may hold notes.
      await tx.update(leads).set({
        aliases: sql`(select array(select distinct x from unnest(${leads.aliases} || ${sql.param(ids)}::text[]) x where x <> ${leads.sourceId}))`,
        phone: keep(leads.phone, r.phone), email: keep(leads.email, r.email), facebook: keep(leads.facebook, r.facebook), sector: keep(leads.sector, r.sector),
        confidence: r.confidence, branches: r.branches,
      }).where(eq(leads.id, mine[0]));
    }
    for (let i = 0; i < fresh.length; i += 500) await tx.insert(leads).values(fresh.slice(i, i + 500));
    console.log(`${file}: ${fresh.length} added, ${there} already there`);
  });
}
await client.end();
