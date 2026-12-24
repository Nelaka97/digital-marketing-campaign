import { and, asc, desc, eq, isNull, sql, type SQL } from "drizzle-orm";
import { db } from "../db";
import { leads, siteChecks, stageEvents, type Lead } from "../db/schema";
import { SITE_STATUSES, type SiteStatus, type Stage } from "./constants";
import { checkSite, findSite, type Business, type SiteResult } from "./site-check";

export type Filters = { id?: number; q?: string; city?: string; sector?: string; site?: SiteStatus | "leads"; stage?: Stage };
export type Counts = { total: number; shown: number; city: Record<string, number>; sector: Record<string, number>; site: Record<string, number>; stage: Record<string, number> };
/** What a list row and a board card show. The drawer loads the rest. */
const row = {
  id: leads.id, name: leads.name, sector: leads.sector, category: leads.category, city: leads.city, address: leads.address, lat: leads.lat, lng: leads.lng,
  phone: leads.phone, email: leads.email, website: leads.website, siteStatus: leads.siteStatus, stage: leads.stage, branches: leads.branches,
  finding: sql<string | null>`${leads.findings}[1]`,
};
export type LeadRow = Pick<Lead, Exclude<keyof typeof row, "finding">> & { finding: string | null };

const MARKS = ["āčēģīķļņōŗšūžäöüõéáàèíóúñç", "acegiklnorsuzaouoeaaeiounc"];
const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const isLead = sql`${leads.siteStatus} in ('none', 'down', 'outdated', 'unlisted')`;

/** Every word has to appear somewhere on the lead. Accents do not matter. */
function matches(q = ""): SQL | undefined {
  const words = plain(q).split(/\s+/).filter(Boolean).slice(0, 8);
  if (!words.length) return undefined;
  const text = sql`translate(lower(concat_ws(' ', ${leads.name}, ${leads.category}, ${leads.city}, ${leads.address}, ${leads.phone}, ${leads.email}, ${leads.website}, ${leads.notes})), ${MARKS[0]}, ${MARKS[1]})`;
  return and(...words.map((w) => sql`position(${w} in ${text}) > 0`));
}
const where = (f: Filters) => and(
  f.id ? eq(leads.id, f.id) : undefined, matches(f.q), f.city ? eq(leads.city, f.city) : undefined, f.sector ? eq(leads.sector, f.sector) : undefined,
  f.site === "leads" ? isLead : f.site ? eq(leads.siteStatus, f.site) : undefined, f.stage ? eq(leads.stage, f.stage) : undefined,
);

/** Best opportunity first: the site_status enum is declared in that order. Businesses that are surely open go before doubtful ones. */
export const listLeads = (f: Filters, limit: number, offset = 0): Promise<LeadRow[]> =>
  db.select(row).from(leads).where(where(f))
    .orderBy(leads.siteStatus, desc(sql`round(coalesce(${leads.confidence}, 1)::numeric, 1)`), leads.name, leads.id).limit(limit).offset(offset);

/** [id, lat, lng, position in SITE_STATUSES] for each lead on the map. Arrays keep thousands of pins small. */
export async function listPins(f: Filters): Promise<[number, number, number, number][]> {
  const pins = await db.select({ id: leads.id, lat: leads.lat, lng: leads.lng, s: leads.siteStatus }).from(leads)
    .where(and(where(f), sql`${leads.lat} is not null and ${leads.lng} is not null`));
  return pins.map((p) => [p.id, p.lat!, p.lng!, SITE_STATUSES.indexOf(p.s)]);
}

/** How many leads each filter choice would show, given the other filters. */
export async function countLeads(f: Filters): Promise<Counts> {
  const cells = await db.select({ city: leads.city, sector: leads.sector, site: leads.siteStatus, stage: leads.stage, n: sql<number>`count(*)::int` })
    .from(leads).where(matches(f.q)).groupBy(leads.city, leads.sector, leads.siteStatus, leads.stage);
  const out: Counts = { total: 0, shown: 0, city: {}, sector: {}, site: {}, stage: {} };
  for (const c of cells) {
    const ok = {
      city: !f.city || c.city === f.city, sector: !f.sector || c.sector === f.sector, stage: !f.stage || c.stage === f.stage,
      site: !f.site || (f.site === "leads" ? SITE_STATUSES.indexOf(c.site) < 4 : c.site === f.site),
    };
    const facets = ["city", "sector", "site", "stage"] as const;
    for (const k of facets) if (c[k] && facets.every((o) => o === k || ok[o])) out[k][c[k]] = (out[k][c[k]] ?? 0) + c.n;
    if (facets.every((o) => ok[o])) out.shown += c.n;
    out.total += c.n;
  }
  return out;
}

export async function getLead(id: number) {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead) return null;
  return { lead, history: await db.select().from(stageEvents).where(eq(stageEvents.leadId, id)).orderBy(asc(stageEvents.id)) };
}

export async function moveStage(id: number, to: Stage) {
  await db.transaction(async (tx) => {
    const [lead] = await tx.select({ stage: leads.stage }).from(leads).where(eq(leads.id, id)).for("update");
    if (!lead) throw new Error("This lead was deleted");
    if (lead.stage === to) return;
    await tx.update(leads).set({ stage: to }).where(eq(leads.id, id));
    await tx.insert(stageEvents).values({ leadId: id, from: lead.stage, to });
  });
}

export type LeadValues = Pick<Lead, "name" | "sector" | "category" | "city" | "address" | "phone" | "email" | "website" | "facebook" | "notes" | "siteStatus">;

/** Saves the lead form. A new website address clears the old verdict, unless the person picked a status in the same save.
 *  A picked status is the person's own verdict, and picking "Not checked yet" hands the lead back to the checker. */
export async function updateLead(id: number, values: LeadValues) {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!old) throw new Error("This lead was deleted");
    const moved = old.website !== values.website;
    const picked = old.siteStatus !== values.siteStatus;
    await tx.update(leads).set({
      ...values,
      ...(moved && { findings: [], siteCheckedAt: null, websiteGuessed: false, siteByHand: false, siteStatus: picked ? values.siteStatus : "unchecked" as const }),
      ...(picked && { siteByHand: values.siteStatus !== "unchecked" }),
      ...(picked && values.siteStatus === "unchecked" && { findings: [], siteCheckedAt: null }),
    }).where(eq(leads.id, id));
  });
}

const HOUR = 3_600_000;
/** The map data doubts that these are still open, so a dead website on top of that points to a closed business. */
const DOUBTFUL = 0.6;
export type CheckOutcome = SiteResult & { kept: boolean };

/** Opens the lead's website and stores the result. A check that could not finish never replaces an earlier verdict, and no
 *  check replaces a verdict that a person set. A failing site needs several checks, an hour apart, before it counts as down. */
export async function runSiteCheck(id: number, check: (url: string, business: Business) => Promise<SiteResult> = checkSite): Promise<CheckOutcome | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead?.website) return null;
  const r = await check(lead.website, lead);
  if (r.offline) return { ...r, kept: true };
  return db.transaction(async (tx) => {
    const [now] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!now || now.website !== lead.website) return null;
    const domain = lead.website!.replace(/^https?:\/\//, "");
    let { status, findings } = r;
    if (status === "unchecked" && r.settle) {
      const past = await tx.select().from(siteChecks).where(eq(siteChecks.leadId, id)).orderBy(desc(siteChecks.id));
      let last = Date.now(), fails = 1;
      for (const c of past) {
        if (c.status !== "unchecked" && c.status !== "down") break;
        if (last - c.checkedAt.getTime() >= HOUR) { fails++; last = c.checkedAt.getTime(); }
      }
      if (fails >= r.settle.checks) { status = r.settle.status; findings = [...findings, `Failed on ${fails} checks at least an hour apart`]; }
    }
    if (status === "down" && !now.websiteGuessed && now.confidence !== null && now.confidence < DOUBTFUL) {
      status = "closed"; findings = [...findings, "The map data also doubts that the business is still open"];
    }
    await tx.insert(siteChecks).values({ leadId: id, status: r.status, httpStatus: r.httpStatus, finalUrl: r.finalUrl, findings: r.findings });
    const kept = now.siteByHand || (status === "unchecked" && now.siteStatus !== "unchecked");
    if (kept) return { ...r, status, findings, kept };
    // A guessed address only counts when a working page there belongs to this business.
    let website: string | null = now.website;
    const shut = status === "unclear" && r.httpStatus !== 200; // it answers, but nobody could read it
    if (now.websiteGuessed && status !== "unchecked" && !shut && !((status === "ok" || status === "outdated") && r.mentions)) {
      website = null;
      findings = [status === "ok" || status === "outdated" || status === "unclear" ? `No website listed. Its email is at ${domain}, which is a site that does not mention it` : `No website listed, and its email domain ${domain} has no working website`];
      status = "unlisted";
    }
    await tx.update(leads).set({ siteStatus: status, findings, website, websiteGuessed: now.websiteGuessed && status === "unchecked", siteCheckedAt: new Date() }).where(eq(leads.id, id));
    return { ...r, status, findings, kept };
  });
}

/** Tries the likely addresses of a lead without a website. Finds one: it is checked like any other. Finds none: says how far that was confirmed. */
export async function runSiteSearch(id: number, find: typeof findSite = findSite, check?: (url: string, business: Business) => Promise<SiteResult>): Promise<CheckOutcome | null> {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead || lead.website || !["unlisted", "unchecked"].includes(lead.siteStatus) || lead.siteByHand) return null;
  const untouched = and(isNull(leads.website), eq(leads.siteByHand, false)); // the search takes a while, and the lead may be edited meanwhile
  const { website, tried, offline } = await find(lead);
  if (offline) return { status: "unlisted", findings: [], httpStatus: null, finalUrl: null, offline, kept: true };
  if (website) {
    await db.update(leads).set({ website, siteStatus: "unchecked", findings: [], siteCheckedAt: null }).where(and(eq(leads.id, id), untouched));
    return runSiteCheck(id, check);
  }
  const note = tried.length ? `No website in the open data, and none with its phone or email at ${tried.slice(0, 3).join(", ")}` : "No website in the open data";
  const findings = [...lead.findings.filter((f) => !f.startsWith("No website in the open data")), note];
  await db.update(leads).set({ siteStatus: "unlisted", findings, siteCheckedAt: new Date() }).where(and(eq(leads.id, id), untouched));
  return { status: "unlisted", findings, httpStatus: null, finalUrl: null, kept: false };
}

