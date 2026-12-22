import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../db";
import { leads, siteChecks, stageEvents } from "../db/schema";
import type { Stage } from "./constants";
import { checkSite } from "./site-check";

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

export async function runSiteCheck(id: number) {
  const [lead] = await db.select().from(leads).where(eq(leads.id, id));
  if (!lead?.website) return null;
  const r = await checkSite(lead.website);
  await db.transaction(async (tx) => {
    await tx.insert(siteChecks).values({ leadId: id, status: r.status, httpStatus: r.httpStatus, finalUrl: r.finalUrl, findings: r.findings });
    await tx.update(leads).set({ siteStatus: r.status, findings: r.findings, siteCheckedAt: new Date() }).where(eq(leads.id, id));
  });
  return r;
}
