import { type NextRequest } from "next/server";
import { z } from "zod";
import { SITE_STATUSES, STAGES } from "@/lib/constants";
import { countLeads, listLeads, listPins } from "@/lib/leads";

const text = z.string().trim().max(200).optional();
const Query = z.object({
  id: z.coerce.number().int().positive().optional(), q: text, city: text, sector: text, site: z.enum(["leads", ...SITE_STATUSES]).optional(), stage: z.enum(STAGES).optional(),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0), limit: z.coerce.number().int().min(1).max(200).default(60),
  /** "all" adds the counts and the map pins, which do not change from one page of the list to the next. */
  with: z.enum(["rows", "all"]).default("rows"),
});

export async function GET(req: NextRequest) {
  const q = Query.safeParse(Object.fromEntries([...req.nextUrl.searchParams].filter(([, v]) => v)));
  if (!q.success) return Response.json({ error: "These filters are not valid" }, { status: 400 });
  const { offset, limit, with: parts, ...filters } = q.data;
  if (parts === "rows") return Response.json({ rows: await listLeads(filters, limit, offset) });
  const [rows, counts, pins] = await Promise.all([listLeads(filters, limit, offset), countLeads(filters), listPins(filters)]);
  return Response.json({ rows, counts, pins });
}
