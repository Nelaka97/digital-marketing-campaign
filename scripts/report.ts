/** npm run report                      Counts the leads by city, category and website status.
 *  npm run report -- leads.csv         Also writes every lead worth a pitch to a file, the strongest first. */
import { writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { eq, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
try { process.loadEnvFile(); } catch {}
const { client, db } = await import("../db");
const { leads } = await import("../db/schema");
const { institution, ranking, signs, strength } = await import("../lib/leads");
const { grade, why } = await import("../lib/strength");
const { CONFIRMED, LEAD_STATUSES, SECTOR_LABEL, SITE_LABEL, SITE_STATUSES } = await import("../lib/constants");

export async function report() {
  for (const by of [leads.city, leads.sector]) {
    const rows = await db.select({ key: by, status: leads.siteStatus, n: sql<number>`count(*)::int` }).from(leads).groupBy(by, leads.siteStatus);
    const table: Record<string, Record<string, number>> = {};
    for (const r of rows) for (const k of [SECTOR_LABEL[r.key ?? ""] ?? r.key ?? "None", "Total"]) {
      const line = (table[k] ??= Object.fromEntries([["All", 0], ...SITE_STATUSES.map((s) => [SITE_LABEL[s], 0])]));
      line.All += r.n; line[SITE_LABEL[r.status]] += r.n;
    }
    console.table(Object.fromEntries(Object.entries(table).sort(([, a], [, b]) => a.All - b.All)));
  }
  for (const [label, statuses] of [["Confirmed leads", CONFIRMED], ["Probably no website", ["unlisted"]]] as const) {
    const [n] = await db.select({ leads: sql<number>`count(*)::int`, businesses: sql<number>`count(distinct coalesce(${leads.siteOf}, ${leads.id}))::int` }).from(leads).where(inArray(leads.siteStatus, [...statuses]));
    console.log(`${label}: ${n.businesses} businesses${n.leads > n.businesses ? `, listed as ${n.leads} leads because some have branches` : ""}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  await report();
  const file = process.argv[2];
  if (file) {
    const parent = alias(leads, "parent");
    const rows = (await db.select({ lead: leads, parent: parent.name, strength: strength.mapWith(Number).as("strength"), signs: signs.mapWith(Number), institution }).from(leads).leftJoin(parent, eq(parent.id, leads.siteOf)).where(inArray(leads.siteStatus, LEAD_STATUSES)).orderBy(...ranking)).map((r) => ({ ...r.lead, parent: r.parent, strength: r.strength, signs: r.signs, institution: r.institution, finding: r.lead.findings[0] ?? null }));
    // A leading =, +, - or @ would run as a formula in a spreadsheet, so those cells start with an apostrophe. Phone numbers are safe.
    const cell = (v: unknown) => { const t = String(v ?? ""); return `"${(/^[=@\-+]/.test(t) && !/^\+[\d ]+$/.test(t) ? `'${t}` : t).replaceAll('"', '""')}"`; };
    const lines = rows.map((l) => [grade(l), why(l), CONFIRMED.includes(l.siteStatus) ? "Yes" : "No", l.name, SECTOR_LABEL[l.sector ?? ""], l.category, l.city, l.address, l.phone, l.email, SITE_LABEL[l.siteStatus], l.findings.join("; "), l.website, l.facebook, l.confidence, l.active === null ? "" : l.active ? "Yes" : "No", l.activity, l.parent].map(cell).join(","));
    await writeFile(file, `\ufeffStrength,Why,Confirmed,Name,Category,Type,City,Address,Phone,Email,Website status,Reason,Website,Facebook,Sure it is open (0 to 1),Seen active,Activity,Branch of\n${lines.join("\n")}\n`);
    console.log(`${rows.length} leads written to ${file}`);
  }
  await client.end();
}
