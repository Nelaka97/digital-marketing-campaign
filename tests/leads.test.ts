import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { SiteResult } from "../lib/site-check";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("leads in the database", async () => {
  if (!url) return;
  const { client, db } = await import("../db");
  const { leads, siteChecks, stageEvents } = await import("../db/schema");
  const { countLeads, listLeads, moveStage, runSiteCheck, runSiteSearch, updateLead } = await import("../lib/leads");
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
  it("never replaces a verdict that a person set", async () => {
    await updateLead(id, { ...(await read()), siteStatus: "closed" });
    expect(await runSiteCheck(id, result({ status: "ok" }))).toMatchObject({ kept: true });
    expect(await read()).toMatchObject({ siteStatus: "closed", siteByHand: true });
  });
  it("calls a failing site down only after checks an hour apart", async () => {
    await db.update(leads).set({ siteStatus: "unchecked", findings: [] }).where(eq(leads.id, id));
    const fail = result({ status: "unchecked", findings: ["No answer"], settle: { status: "down", checks: 2 } });
    await runSiteCheck(id, fail); await runSiteCheck(id, fail);
    expect((await read()).siteStatus).toBe("unchecked");
    await db.update(siteChecks).set({ checkedAt: new Date(Date.now() - 3_700_000) }).where(eq(siteChecks.leadId, id));
    await runSiteCheck(id, fail);
    expect(await read()).toMatchObject({ siteStatus: "down", findings: ["No answer", "Failed on 2 checks at least an hour apart"] });
  });
  it("reads a dead site as a closed business when the map data doubts it too", async () => {
    await db.update(leads).set({ confidence: 0.5 }).where(eq(leads.id, id));
    await runSiteCheck(id, result({ status: "down", findings: ["For sale"] }));
    expect((await read()).siteStatus).toBe("closed");
  });
  it("drops an address guessed from the email when the site is somebody else's", async () => {
    await db.update(leads).set({ websiteGuessed: true, siteStatus: "unchecked" }).where(eq(leads.id, id));
    await runSiteCheck(id, result({ status: "ok", mentions: false }));
    expect(await read()).toMatchObject({ siteStatus: "unlisted", website: null, websiteGuessed: false });
    await db.update(leads).set({ website: "https://a.lv", websiteGuessed: true, siteStatus: "unchecked" }).where(eq(leads.id, id));
    await runSiteCheck(id, result({ status: "unclear", findings: ["Mentions neither the business nor Latvia"] }));
    expect(await read()).toMatchObject({ siteStatus: "unlisted", website: null });
  });
  it("adds a website found at a likely address", async () => {
    await db.update(leads).set({ website: null, siteStatus: "unlisted" }).where(eq(leads.id, id));
    await runSiteSearch(id, async () => ({ website: "https://krogs.lv", tried: ["krogs.lv"] }), result({ status: "outdated", findings: ["Old"] }));
    expect(await read()).toMatchObject({ siteStatus: "outdated", website: "https://krogs.lv" });
  });
  it("saves nothing while offline", async () => {
    await runSiteCheck(id, result({ status: "unchecked", offline: true }));
    expect(await db.select().from(siteChecks).where(eq(siteChecks.leadId, id))).toEqual([]);
  });
  it("filters and searches without accents", async () => {
    await db.update(leads).set({ name: "Šķūnis Žagars", city: "Rīga", sector: "testing" }).where(eq(leads.id, id));
    expect((await listLeads({ q: "zagars skunis", sector: "testing" }, 10)).map((l) => l.id)).toEqual([id]);
    expect(await countLeads({ sector: "testing", site: "ok" })).toMatchObject({ shown: 0, site: { down: 1 }, city: {} });
  });
  it("records each stage move once", async () => {
    await moveStage(id, "contacted"); await moveStage(id, "contacted");
    expect(await db.select().from(stageEvents).where(eq(stageEvents.leadId, id))).toMatchObject([{ from: "new", to: "contacted" }]);
  });
});
