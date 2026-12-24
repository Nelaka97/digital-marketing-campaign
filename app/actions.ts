"use server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { leads } from "@/db/schema";
import { SITE_STATUSES, STAGES } from "@/lib/constants";
import { getLead, moveStage, runSiteCheck, updateLead } from "@/lib/leads";

const Id = z.number().int().positive().max(2147483647);
const blank = z.string().trim().max(5000).transform((v) => v || null);
const Form = z.object({
  name: z.string().trim().min(1).max(200), sector: blank, city: blank,
  category: blank, address: blank, phone: blank, email: blank, website: blank, facebook: blank, notes: blank,
  siteStatus: z.enum(SITE_STATUSES), active: z.enum(["", "yes", "no"]).transform((v) => (v ? v === "yes" : null)), activity: blank,
});

export async function setStage(id: number, stage: string) {
  await moveStage(Id.parse(id), z.enum(STAGES).parse(stage));
}

/** Saves an existing lead, or adds a new one when id is null. Returns its id. */
export async function saveLead(id: number | null, form: FormData) {
  const values = Form.parse(Object.fromEntries(form));
  if (id === null) {
    const [row] = await db.insert(leads).values({ ...values, siteByHand: values.siteStatus !== "unchecked", source: "Added by hand" }).returning({ id: leads.id });
    return row.id;
  }
  await updateLead(Id.parse(id), values);
  return id;
}

export async function deleteLead(id: number) {
  await db.delete(leads).where(eq(leads.id, Id.parse(id)));
}

export async function checkWebsite(id: number) {
  const r = await runSiteCheck(Id.parse(id));
  return r && { status: r.status, kept: r.kept, reason: r.findings[0] };
}

export const loadLead = async (id: number) => getLead(Id.parse(id));
