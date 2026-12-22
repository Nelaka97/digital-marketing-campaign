"use server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { leads } from "@/db/schema";
import { SITE_STATUSES, STAGES } from "@/lib/constants";
import { leadHistory, moveStage, runSiteCheck } from "@/lib/leads";

const Id = z.number().int().positive().max(2147483647);
const blank = z.string().trim().max(5000).transform((v) => v || null);
const Form = z.object({
  name: z.string().trim().min(1).max(200),
  category: blank, address: blank, phone: blank, email: blank, website: blank, facebook: blank, notes: blank,
  siteStatus: z.enum(SITE_STATUSES),
});

export async function setStage(id: number, stage: string) {
  await moveStage(Id.parse(id), z.enum(STAGES).parse(stage));
  revalidatePath("/");
}

/** Saves an existing lead, or adds a new one when id is null. Returns its id. */
export async function saveLead(id: number | null, form: FormData) {
  const values = Form.parse(Object.fromEntries(form));
  const [row] = id === null
    ? await db.insert(leads).values({ ...values, source: "Added by hand" }).returning({ id: leads.id })
    : await db.update(leads).set(values).where(eq(leads.id, Id.parse(id))).returning({ id: leads.id });
  if (!row) throw new Error("This lead was deleted");
  revalidatePath("/");
  return row.id;
}

export async function deleteLead(id: number) {
  await db.delete(leads).where(eq(leads.id, Id.parse(id)));
  revalidatePath("/");
}

export async function checkWebsite(id: number) {
  const r = await runSiteCheck(Id.parse(id));
  revalidatePath("/");
  return r?.status ?? null;
}

export const getHistory = async (id: number) => leadHistory(Id.parse(id));
