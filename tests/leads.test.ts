import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { SiteResult } from "../lib/site-check";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("leads in the database", async () => {
  if (!url) return;
  const { client, db } = await import("../db");
  const { leads, stageEvents } = await import("../db/schema");
  const { moveStage, runSiteCheck, updateLead } = await import("../lib/leads");
  const made: number[] = [];
  let id: number;
  const read = async () => (await db.select().from(leads).where(eq(leads.id, id)))[0];
  const result = (r: Partial<SiteResult>) => async () => ({ status: "ok", findings: [], httpStatus: 200, finalUrl: null, ...r }) as SiteResult;

  beforeEach(async () => {
    [{ id }] = await db.insert(leads).values({ source: "test", name: "Krogs", website: "https://a.lv", siteStatus: "down", findings: ["Broken"], siteCheckedAt: new Date() }).returning({ id: leads.id });
    made.push(id);
  });
  afterAll(async () => { for (const m of made) await db.delete(leads).where(eq(leads.id, m)); await client.end(); });

  it("clears the verdict when the website changes", async () => {
    await updateLead(id, { ...(await read()), website: "https://b.lv" });
    expect(await read()).toMatchObject({ siteStatus: "unchecked", findings: [], siteCheckedAt: null });
  });
  it("respects a status picked in the same save", async () => {
    await updateLead(id, { ...(await read()), website: "https://b.lv", siteStatus: "ok" });
    expect(await read()).toMatchObject({ siteStatus: "ok", findings: [] });
  });
  it("keeps the verdict when only the notes change", async () => {
    await updateLead(id, { ...(await read()), notes: "Call Monday" });
    expect(await read()).toMatchObject({ siteStatus: "down", findings: ["Broken"], notes: "Call Monday" });
  });
  it("keeps the last verdict when a check cannot finish", async () => {
    expect(await runSiteCheck(id, result({ status: "unchecked", findings: ["Blocked"] }))).toMatchObject({ kept: true });
    expect(await read()).toMatchObject({ siteStatus: "down", findings: ["Broken"] });
  });
  it("stores a new verdict", async () => {
    await runSiteCheck(id, result({ status: "outdated", findings: ["Old"] }));
    expect(await read()).toMatchObject({ siteStatus: "outdated", findings: ["Old"] });
  });
  it("drops a result for an address that changed meanwhile", async () => {
    const r = await runSiteCheck(id, async () => { await updateLead(id, { ...(await read()), website: "https://b.lv" }); return result({})(); });
    expect(r).toBeNull();
    expect((await read()).siteStatus).toBe("unchecked");
  });
  it("records each stage move once", async () => {
    await moveStage(id, "contacted"); await moveStage(id, "contacted");
    expect(await db.select().from(stageEvents).where(eq(stageEvents.leadId, id))).toMatchObject([{ from: "new", to: "contacted" }]);
  });
});
