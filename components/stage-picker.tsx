import type { LeadRow } from "@/lib/leads";
import { STAGE_LABEL, STAGES, type Stage } from "@/lib/constants";
import type { Move } from "./workspace";

export function StagePicker({ lead, onMove }: { lead: LeadRow; onMove: Move }) {
  return (
    <select className="picker" data-stage={lead.stage} aria-label={`Stage for ${lead.name}`} value={lead.stage} onChange={(e) => onMove(lead, e.target.value as Stage)}>
      {STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}
    </select>
  );
}
