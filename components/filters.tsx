"use client";
import { ChevronDown, Layers, MapPin } from "lucide-react";
import type { Counts, Filters as Values } from "@/lib/leads";
import { CITY_NAMES, CONFIRMED, SECTOR_LABEL, SECTORS } from "@/lib/constants";

type Props = { filters: Values; counts: Counts | null; onChange: (f: Partial<Values>) => void };

/** City and category. Each choice shows how many leads it has under the other filters. */
export function Filters({ filters, counts, onChange }: Props) {
  const sum = (c?: Record<string, number>) => Object.values(c ?? {}).reduce((a, b) => a + b, 0).toLocaleString("en-GB");
  const n = (c: Record<string, number> | undefined, k: string) => (counts ? ` (${(c?.[k] ?? 0).toLocaleString("en-GB")})` : "");
  return (
    <div className="filters">
      <label data-on={!!filters.city}><MapPin aria-hidden size={16} />
        <select aria-label="City" value={filters.city ?? ""} onChange={(e) => onChange({ city: e.target.value || undefined })}>
          <option value="">All cities{counts && ` (${sum(counts.city)})`}</option>
          {CITY_NAMES.map((c) => <option key={c} value={c}>{c}{n(counts?.city, c)}</option>)}
        </select><ChevronDown aria-hidden size={14} />
      </label>
      <label data-on={!!filters.sector}><Layers aria-hidden size={16} />
        <select aria-label="Category" value={filters.sector ?? ""} onChange={(e) => onChange({ sector: e.target.value || undefined })}>
          <option value="">All categories{counts && ` (${sum(counts.sector)})`}</option>
          {SECTORS.map((s) => <option key={s} value={s}>{SECTOR_LABEL[s]}{n(counts?.sector, s)}</option>)}
        </select><ChevronDown aria-hidden size={14} />
      </label>
      <button className="chip" aria-pressed={filters.site === "leads"} onClick={() => onChange({ site: filters.site === "leads" ? undefined : "leads" })}>Confirmed leads{counts && ` (${CONFIRMED.reduce((a, s) => a + (counts.site[s] ?? 0), 0).toLocaleString("en-GB")})`}</button>
    </div>
  );
}
