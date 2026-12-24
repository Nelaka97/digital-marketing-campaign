import type { Lead } from "@/db/schema";
import { SITE_LABEL } from "@/lib/constants";
import { StagePicker } from "./stage-picker";
import type { Move } from "./workspace";

type Props = { leads: Lead[]; hover: number | null; selected: number | null; onHover: (id: number | null) => void; onOpen: (id: number) => void; onMove: Move };

export function LeadList({ leads, hover, selected, onHover, onOpen, onMove }: Props) {
  return (
    <ul className="list">
      {leads.map((l) => (
        <li key={l.id} data-hover={hover === l.id} data-open={selected === l.id} onPointerEnter={() => onHover(l.id)} onPointerLeave={() => onHover(null)}>
          <i className={`bar ${l.siteStatus}`} />
          <div className="who">
            <button className="name" onClick={() => onOpen(l.id)} onFocus={() => onHover(l.id)} onBlur={() => onHover(null)}>{l.name}</button>
            <span>{[l.category, l.address].filter(Boolean).join(", ")}</span>
          </div>
          <div className="site"><b><i className={`dot ${l.siteStatus}`} />{SITE_LABEL[l.siteStatus]}</b><span>{l.findings[0] ?? l.website?.replace(/^https?:\/\/(www\.)?|\/$/g, "")}</span></div>
          <div className="contact"><b>{l.phone ?? "No phone"}</b><span>{l.email ?? "No email"}</span></div>
          <StagePicker lead={l} onMove={onMove} />
        </li>
      ))}
    </ul>
  );
}
