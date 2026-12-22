import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { leads, siteChecks, stageEvents, type Lead } from "../db/schema";
import type { Stage } from "./constants";
import { checkSite, type SiteResult } from "./site-check";

/** The site_status enum is declared best opportunity first, so its own order ranks the list. */
export const listLeads = () =>
  db.select().from(leads).orderBy(leads.siteStatus, desc(sql`cardinality(${leads.findings})`), leads.name);

export const leadHistory = (id: number) =>
  db.select().from(stageEvents).where(eq(stageEvents.leadId, id)).orderBy(asc(stageEvents.id));

export async function moveStage(id: number, to: Stage) {
  await db.transaction(async (tx) => {
    const [lead] = await tx.select({ stage: leads.stage }).from(leads).where(eq(leads.id, id)).for("update");
    if (!lead) throw new Error("This lead was deleted");
    if (lead.stage === to) return;
    await tx.update(leads).set({ stage: to }).where(eq(leads.id, id));
    await tx.insert(stageEvents).values({ leadId: id, from: lead.stage, to });
  });
}

export type LeadValues = Pick<Lead, "name" | "category" | "address" | "phone" | "email" | "website" | "facebook" | "notes" | "siteStatus">;

/** Saves the lead form. A new website address clears the old verdict, unless the person picked a status in the same save. */
export async function updateLead(id: number, values: LeadValues) {
  return db.transaction(async (tx) => {
    const [old] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!old) throw new Error("This lead was deleted");
    const moved = old.website !== values.website;
    const picked = old.siteStatus !== values.siteStatus;
    await tx.update(leads).set({
      ...values,
      ...(moved && { findings: [], siteCheckedAt: null, siteStatus: picked ? values.siteStatus : "unchecked" as const }),
    }).where(eq(leads.id, id));
  });
}

/** Opens the lead's website and stores the result. A check that could not finish never replaces an earlier verdict. */
export async function runSiteCheck(id: number, check: (url: string) => Promise<SiteResult> = checkSite) {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead?.website) return null;
  const r = await check(lead.website);
  return db.transaction(async (tx) => {
    const [now] = await tx.select().from(leads).where(eq(leads.id, id)).for("update");
    if (!now || now.website !== lead.website) return null;
    await tx.insert(siteChecks).values({ leadId: id, status: r.status, httpStatus: r.httpStatus, finalUrl: r.finalUrl, findings: r.findings });
    const kept = r.status === "unchecked" && now.siteStatus !== "unchecked";
    if (!kept) await tx.update(leads).set({ siteStatus: r.status, findings: r.findings, siteCheckedAt: new Date() }).where(eq(leads.id, id));
    return { ...r, kept };
  });
}
