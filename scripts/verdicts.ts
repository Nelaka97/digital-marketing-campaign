/** npm run verdicts -- data/verdicts.json   Records what a person found out about leads. Automatic checks leave these alone.
 *  [{ "sourceId": "overture:...", "status": "closed", "findings": ["Listings say it closed for good"], "website": "https://..." }]
 *  "id" works instead of "sourceId". Leave "website" out to keep the saved one, or use null to remove it. */
import { readFile } from "node:fs/promises";
import { eq, or, sql } from "drizzle-orm";
import { z } from "zod";
try { process.loadEnvFile(); } catch {}
const { client, db } = await import("../db");
const { leads, siteChecks } = await import("../db/schema");
const { followSite } = await import("../lib/leads");
const { SITE_STATUSES } = await import("../lib/constants");

const Verdict = z.object({
  id: z.number().int().optional(), sourceId: z.string().optional(), status: z.enum(SITE_STATUSES),
  findings: z.array(z.string().min(1)).min(1), website: z.string().nullable().optional(),
}).refine((v) => v.id !== undefined || v.sourceId, "Each verdict needs an id or a sourceId");
let saved = 0;
for (const v of z.array(Verdict).parse(JSON.parse(await readFile(process.argv[2] ?? "data/verdicts.json", "utf8")))) {
  const [lead] = await db.update(leads).set({
    siteStatus: v.status, findings: v.findings, siteByHand: v.status !== "unchecked", siteCheckedAt: new Date(), websiteGuessed: false, ...(v.website !== undefined && { website: v.website }),
  }).where(v.id !== undefined ? eq(leads.id, v.id) : or(eq(leads.sourceId, v.sourceId!), sql`${v.sourceId!} = any(${leads.aliases})`)).returning({ id: leads.id });
  if (!lead) { console.log(`Not found: ${v.sourceId ?? v.id}`); continue; }
  await db.insert(siteChecks).values({ leadId: lead.id, status: v.status, findings: v.findings });
  await followSite(lead.id);
  saved++;
}
console.log(`${saved} verdicts saved`);
await client.end();
