/** npm run check-sites             Checks leads that have a website and were never checked.
 *  npm run check-sites -- --all    Checks every lead that has a website. */
import { and, eq, isNotNull } from "drizzle-orm";
try { process.loadEnvFile(); } catch {}
const { client, db } = await import("../db");
const { leads } = await import("../db/schema");
const { runSiteCheck } = await import("../lib/leads");

const all = process.argv.includes("--all");
const queue = await db.select({ id: leads.id, name: leads.name }).from(leads)
  .where(and(isNotNull(leads.website), all ? undefined : eq(leads.siteStatus, "unchecked")));
await Promise.all(Array.from({ length: 8 }, async () => {
  for (let l = queue.shift(); l; l = queue.shift()) {
    const r = await runSiteCheck(l.id);
    console.log(`${r?.kept ? "kept" : r?.status}\t${l.name}\t${r?.findings.join("; ")}`);
  }
}));
await client.end();
