import type { LeadRow } from "@/lib/leads";
import { SECTOR_LABEL, SITE_LABEL } from "@/lib/constants";
import { grade, why } from "@/lib/strength";
import { StagePicker } from "./stage-picker";
import type { Move } from "./workspace";

type Props = { leads: LeadRow[]; hover: number | null; selected: number | null; withCity: boolean; onHover: (id: number | null) => void; onOpen: (id: number) => void; onMove: Move };

export const place = (l: Pick<LeadRow, "sector" | "category" | "city" | "address">, withCity = true) =>
  [l.category ?? SECTOR_LABEL[l.sector ?? ""], l.address, withCity ? l.city : null].filter(Boolean).join(", ");

export function LeadList({ leads, hover, selected, withCity, onHover, onOpen, onMove }: Props) {
  return (
    <ul className="list">
      {leads.map((l) => (
        <li key={l.id} data-hover={hover === l.id} data-open={selected === l.id} onPointerEnter={() => onHover(l.id)} onPointerLeave={() => onHover(null)}>
          <i className={`bar ${l.siteStatus}`} />
          <div className="who">
            <button className="name" onClick={() => onOpen(l.id)} onFocus={() => onHover(l.id)} onBlur={() => onHover(null)}>{l.name}</button>
            <span>{place(l, withCity)}</span>
          </div>
          <div className="site"><b><i className={`dot ${l.siteStatus}`} />{SITE_LABEL[l.siteStatus]}{grade(l) && <em className="grade" data-grade={grade(l)}>{grade(l)}</em>}</b><span title={why(l) ?? l.finding ?? undefined}>{why(l) ?? l.finding ?? l.website?.replace(/^https?:\/\/(www\.)?|\/$/g, "")}</span></div>
          <div className="contact"><b>{l.phone ?? "No phone"}</b><span>{l.email ?? "No email"}</span></div>
          <StagePicker lead={l} onMove={onMove} />
        </li>
      ))}
    </ul>
  );
}
