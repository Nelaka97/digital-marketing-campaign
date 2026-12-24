import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SiteResult } from "../lib/site-check";
import { grade, why } from "../lib/strength";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;

describe.skipIf(!url)("leads in the database", async () => {
  if (!url) return;
  const { client, db } = await import("../db");
  const { leads, siteChecks, stageEvents } = await import("../db/schema");
  const { countLeads, joinBranch, listLeads, moveStage, runSiteCheck, runSiteSearch, updateLead } = await import("../lib/leads");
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
  describe("branches of a business that has a website", () => {
    const add = async (v: Partial<typeof leads.$inferInsert>) => { const [l] = await db.insert(leads).values({ source: "test", name: "x", city: "Testpils", sector: "testing", siteStatus: "unlisted", ...v }).returning(); made.push(l.id); return l; };
    const see = async (n: number) => (await db.select().from(leads).where(eq(leads.id, n)))[0];
    const no = async () => "";
    const parent = (v = {}) => add({ name: "Klīnika Zvirbulis", website: "https://zvirbulis.test", siteStatus: "down", findings: ["Old"], ...v });
    it("follows the verdict of a site that lists the branch's phone", async () => {
      const p = await parent(), b = await add({ name: "Zvirbulis Imanta", city: "Citpils", phone: "+37167000001" });
      await joinBranch(b.id, async () => "Tel. 67 000 001");
      expect(await see(b.id)).toMatchObject({ siteStatus: "down", website: "https://zvirbulis.test", siteOf: p.id, findings: ["Shares the website of Klīnika Zvirbulis (that website lists this place)", "Old"] });
      await runSiteCheck(b.id, result({ status: "outdated", findings: ["No phone view"] }));
      expect(await see(b.id)).toMatchObject({ siteStatus: "outdated", findings: [expect.stringContaining("Shares"), "No phone view"] });
    });
    it("follows a verdict that a person sets on the parent", async () => {
      const p = await parent({ name: "Zvirbulis" }), b = await add({ name: "Zvirbulis Akropole" });
      await joinBranch(b.id, no);
      await updateLead(p.id, { ...(await see(p.id)), siteStatus: "ok" });
      expect(await see(b.id)).toMatchObject({ siteStatus: "ok", siteByHand: false });
    });
    it("accepts the very name in the same city and category", async () => {
      const p = await parent({ name: "Zvirbulis" }), b = await add({ name: "Zvirbulis Akropole" });
      await joinBranch(b.id, no);
      expect((await see(b.id)).siteOf).toBe(p.id);
    });
    it("only notes the same name in another city", async () => {
      await parent({ name: "Zvirbulis" }); const b = await add({ name: "Zvirbulis", city: "Citpils" });
      await joinBranch(b.id, no);
      expect(await see(b.id)).toMatchObject({ siteStatus: "unlisted", siteOf: null, findings: [expect.stringContaining("Check whether")] });
    });
    it("keeps a differently named business of the same owner as a lead", async () => {
      await parent({ email: "owner@inbox.lv" }); const b = await add({ name: "Kafejnīca Rasa", email: "owner@inbox.lv" });
      await joinBranch(b.id, no);
      expect(await see(b.id)).toMatchObject({ siteStatus: "unlisted", siteOf: null, findings: [expect.stringContaining("shares its email")] });
    });
    it("leaves a verdict set by a person alone", async () => {
      await parent({ email: "a@zvirbulis.test" }); const b = await add({ name: "Zvirbulis 2", email: "a@zvirbulis.test", siteByHand: true });
      expect(await joinBranch(b.id, no)).toBeNull();
    });
    afterEach(async () => { await db.delete(leads).where(eq(leads.city, "Testpils")); await db.delete(leads).where(eq(leads.city, "Citpils")); });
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
  it("ranks the strongest leads first", async () => {
    const add = async (name: string, v: object) => made.push((await db.insert(leads).values({ source: "test", name, city: "Rangpils", ...v }).returning({ id: leads.id }))[0].id);
    const old = ["Not set up for phone screens", "Copyright line still says 2014"], http = "No secure connection, so browsers mark it as Not secure";
    await add("fine", { siteStatus: "ok" });
    await add("only http", { siteStatus: "outdated", findings: [http, "No description for Google results"] });
    await add("maybe, closed", { siteStatus: "unlisted", phone: "1", confidence: 0.5 });
    await add("maybe, sure", { siteStatus: "unlisted", phone: "1", email: "a@b.lv", confidence: 1 });
    await add("old", { siteStatus: "outdated", findings: [http, ...old], confidence: 1 });
    await add("none", { siteStatus: "none" });
    const rows = await listLeads({ city: "Rangpils" }, 10);
    expect(rows.map((l) => l.name)).toEqual(["none", "old", "maybe, sure", "only http", "maybe, closed", "fine"]);
    expect(rows.map(why)).toEqual(["Has no website, no contact details", "3 signs of an old site, no contact details", "No website found, phone and email", `${http}, no contact details`, "No website found, phone only, may be closed", null]);
    expect(await countLeads({ city: "Rangpils", site: "leads" })).toMatchObject({ shown: 3 });
  });
  it("ranks a dead website by whether the business is active", async () => {
    const add = async (name: string, v: object) => made.push((await db.insert(leads).values({ source: "test", name, city: "Aktpils", phone: "1", email: "a@b.lv", confidence: 1, ...v }).returning({ id: leads.id }))[0].id);
    await add("dead, quiet", { siteStatus: "down", active: false });
    await add("dead", { siteStatus: "down" });
    await add("dead, active", { siteStatus: "down", active: true });
    await add("a none", { siteStatus: "none", confidence: 0.9 });
    await add("b none", { siteStatus: "none", confidence: 0.95 });
    await add("c none", { siteStatus: "none", facebook: "https://facebook.com/c", confidence: 0.9 });
    const rows = await listLeads({ city: "Aktpils" }, 10);
    expect(rows.map((l) => l.name)).toEqual(["c none", "b none", "a none", "dead, active", "dead", "dead, quiet"]);
    expect(rows.slice(3).map((l) => [grade(l), why(l)])).toEqual([
      ["Strong", "Its website does not work, phone and email, seen active"], ["Good", "Its website does not work, phone and email, check that it is still open"], ["Weak", "Its website does not work, phone and email, no sign of activity"]]);
  });
  it("ranks public bodies and associations low", async () => {
    const add = async (name: string, email: string | null = null) => made.push((await db.insert(leads).values({ source: "test", name, email, city: "Iestpils", siteStatus: "none" }).returning({ id: leads.id }))[0].id);
    for (const [n, e] of [["Talsu mūzikas skola"], ["Vasarnīcu īpašnieku biedrība"], ["Dzintariņš", "rpiidzin@riga.lv"], ["Akciju sabiedrība LPB"], ["Rīgas Privātā Mūzikas Skola"], ["Yamaha Mūzikas Skola"], ["Bārs Rīga", "bars@bars-riga.lv"]] as [string, string?][]) await add(n, e);
    const rows = await listLeads({ city: "Iestpils" }, 10);
    expect(rows.filter((l) => l.institution).map((l) => l.name).sort()).toEqual(["Dzintariņš", "Talsu mūzikas skola", "Vasarnīcu īpašnieku biedrība"]);
    expect(rows.slice(-3).every((l) => l.institution && why(l)!.endsWith("public body or association"))).toBe(true);
  });
  it("joins a place in another category to a parent with a verdict set by hand", async () => {
    const [p] = await db.insert(leads).values({ source: "test", name: "Fontaine Valhalla Hotel", sector: "hotels", city: "Rangpils", phone: "+37120031592", email: "hotel@fontaine.test", website: "http://www.fontaine.test/index.php?url=x", siteStatus: "ok", siteByHand: true, findings: ["Seen"] }).returning();
    const [b] = await db.insert(leads).values({ source: "test", name: "Valhalla Wine & Coffee", sector: "restaurants", city: "Rangpils", phone: "+37120031592", email: "hotel@fontaine.test", siteStatus: "unlisted" }).returning();
    made.push(p.id, b.id);
    await joinBranch(b.id, async () => "");
    expect((await db.select().from(leads).where(eq(leads.id, b.id)))[0]).toMatchObject({ siteOf: p.id, siteStatus: "ok" });
  });
  it("wants more than an address or one shared word in another category", async () => {
    const [p] = await db.insert(leads).values({ source: "test", name: "Hotel Felicita", sector: "hotels", city: "Rangpils", website: "https://hotelfelicita.test", siteStatus: "ok" }).returning();
    const [b] = await db.insert(leads).values({ source: "test", name: "Felicita salons", sector: "beauty", city: "Rangpils", address: "Stirnu iela 32b", phone: "+37129000001", siteStatus: "unlisted" }).returning();
    made.push(p.id, b.id);
    await joinBranch(b.id, async () => "Stirnu iela 32b");
    expect((await db.select().from(leads).where(eq(leads.id, b.id)))[0]).toMatchObject({ siteStatus: "unlisted", siteOf: null });
    await joinBranch(b.id, async () => "29 000 001");
    expect((await db.select().from(leads).where(eq(leads.id, b.id)))[0].siteOf).toBe(p.id);
  });
  it("records each stage move once", async () => {
    await moveStage(id, "contacted"); await moveStage(id, "contacted");
    expect(await db.select().from(stageEvents).where(eq(stageEvents.leadId, id))).toMatchObject([{ from: "new", to: "contacted" }]);
  });
});
