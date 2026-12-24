/** npm run check-sites                 Opens every website that was never checked, then looks for a website for every lead without one.
 *  npm run check-sites -- --retry      Opens again the sites that failed, once an hour has passed since their last check.
 *  npm run check-sites -- --all        Opens every website again. Verdicts set by a person always stay.
 *  Add --city=Rīga or --sector=cars to do a part, or --at-once=8 to go slower than the usual 16 sites at a time.
 *  It can be stopped at any time: each result is saved at once, and the next run carries on from there. */
import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
process.env.UV_THREADPOOL_SIZE ??= "32"; // name lookups use these threads
try { process.loadEnvFile(); } catch {}
const { client, db } = await import("../db");
const { leads } = await import("../db/schema");
const { runSiteCheck, runSiteSearch } = await import("../lib/leads");
const { online } = await import("../lib/site-check");
const { report } = await import("./report");

const option = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const flag = (name: string) => process.argv.includes(`--${name}`);
const city = option("city"), sector = option("sector"), atOnce = Number(option("at-once") ?? 16);
const part = and(eq(leads.siteByHand, false), city ? eq(leads.city, city) : undefined, sector ? eq(leads.sector, sector) : undefined);
const random = sql`md5(${leads.id}::text)`; // spreads the sites of one hosting company over the run

type Job = { id: number; host: string; run: typeof runSiteCheck | ((id: number) => ReturnType<typeof runSiteSearch>) };
const hostOf = (w: string | null) => (w ?? "").replace(/^\w+:\/\//, "").replace(/^www\./, "").split("/")[0].toLowerCase();
const sites = await db.select({ id: leads.id, website: leads.website }).from(leads).where(and(part, isNotNull(leads.website),
  flag("all") ? undefined : eq(leads.siteStatus, "unchecked"),
  flag("retry") ? lt(leads.siteCheckedAt, new Date(Date.now() - 3_600_000)) : flag("all") ? undefined : isNull(leads.siteCheckedAt))).orderBy(asc(random));
const missing = flag("retry") || flag("all") ? [] : await db.select({ id: leads.id }).from(leads)
  .where(and(part, isNull(leads.website), inArray(leads.siteStatus, ["unchecked", "unlisted"]), isNull(leads.siteCheckedAt))).orderBy(asc(random));
const queue: Job[] = [...sites.map((l) => ({ id: l.id, host: hostOf(l.website), run: runSiteCheck })), ...missing.map((l) => ({ id: l.id, host: "", run: (id: number) => runSiteSearch(id) }))];
console.log(`${sites.length} websites to open, ${missing.length} leads to find a website for`);

const total = queue.length, started = Date.now(), busy = new Set<string>(), tally: Record<string, number> = {};
let done = 0, stop = !(await online()), failed = 0;
process.on("SIGINT", () => { if (stop) process.exit(1); stop = true; console.log("Finishing the sites that are open. Run the same command to carry on."); });
await Promise.all(Array.from({ length: atOnce }, async () => {
  while (!stop && queue.length) {
    const i = queue.findIndex((j) => !j.host || !busy.has(j.host)); // one visit at a time per site
    if (i < 0) { await new Promise((r) => setTimeout(r, 200)); continue; }
    const [job] = queue.splice(i, 1);
    busy.add(job.host);
    try {
      const r = await job.run(job.id);
      if (r?.offline && !(await online())) { stop = true; break; }
      tally[r?.status ?? "skipped"] = (tally[r?.status ?? "skipped"] ?? 0) + 1;
    } catch (e) { failed++; console.error(`Lead ${job.id}: ${(e as Error).message}`); if (failed > 50) stop = true; }
    finally { busy.delete(job.host); }
    if (++done % 100 === 0) console.log(`${done} of ${total}, ${Math.round((Date.now() - started) / 60000)} min: ${JSON.stringify(tally)}`);
  }
}));
if (done < total) console.log(`Stopped at ${done} of ${total}. ${(await online()) ? "" : "This machine is offline. "}Run the same command to carry on.`);
await report();
await client.end();
