import { Workspace } from "@/components/workspace";
import { CITY_NAMES, SECTORS, SITE_STATUSES, STAGES } from "@/lib/constants";
import type { Filters } from "@/lib/leads";

/** The filters live in the address, so a view can be bookmarked. */
export default async function Page({ searchParams }: PageProps<"/">) {
  const p = await searchParams;
  const pick = (k: string, allowed?: readonly string[]) => { const v = p[k]; return typeof v === "string" && v && (!allowed || allowed.includes(v)) ? v : undefined; };
  const start = { q: pick("q"), city: pick("city", CITY_NAMES), sector: pick("sector", SECTORS), site: pick("site", ["leads", ...SITE_STATUSES]), stage: pick("stage", STAGES) } as Filters;
  return <Workspace start={start} />;
}
