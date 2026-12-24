import { SITE_LABEL, SITE_STATUSES, STAGE_LABEL, STAGES, type SiteStatus, type Stage } from "@/lib/constants";

const R = 28, ROUND = 2 * Math.PI * R;
const ENDS: Record<SiteStatus, [string, string]> = {
  none: ["#ff9500", "#ffe83b"], down: ["#ff4d5e", "#ff9a5c"], outdated: ["#8a2bff", "#ff2fd0"], unchecked: ["#7a70ad", "#a9a0d6"], ok: ["#16dcf0", "#3a6bff"],
};
const sum = (counts: Partial<Record<string, number>>) => Object.values(counts).reduce<number>((a, b) => a + (b ?? 0), 0);

type Props = {
  bySite: Partial<Record<SiteStatus, number>>; byStage: Partial<Record<Stage, number>>;
  site: SiteStatus | null; stage: Stage | null; onSite: (s: SiteStatus) => void; onStage: (s: Stage) => void;
};

/** Website status rings and stage tubes. Each shows its share of the leads in view, and filters by it when pressed. */
export function Overview({ bySite, byStage, site, stage, onSite, onStage }: Props) {
  const sites = sum(bySite), stages = sum(byStage);
  return (
    <div className="overview">
      <div className="gauges" role="group" aria-label="Filter by website status">
        {SITE_STATUSES.map((s) => {
          const n = bySite[s] ?? 0;
          return (
            <button key={s} className={s} aria-pressed={site === s} title={`${n} of ${sites} leads`} onClick={() => onSite(s)}>
              <span className="gauge">
                <svg viewBox="0 0 64 64" aria-hidden>
                  <defs><linearGradient id={`ring-${s}`}><stop stopColor={ENDS[s][0]} /><stop offset="1" stopColor={ENDS[s][1]} /></linearGradient></defs>
                  <circle className="rail" cx="32" cy="32" r={R} />
                  {n > 0 && <circle className="arc" cx="32" cy="32" r={R} stroke={`url(#ring-${s})`} strokeDasharray={`${(n / sites) * ROUND} ${ROUND}`} />}
                </svg>
                <b>{n}</b>
              </span>
              {SITE_LABEL[s]}
            </button>
          );
        })}
      </div>
      <div className="stages" role="group" aria-label="Stage">
        {STAGES.map((s) => {
          const n = byStage[s] ?? 0;
          return (
            <button key={s} data-stage={s} aria-pressed={stage === s} title={`${n} of ${stages} leads`} onClick={() => onStage(s)}>
              <i className="tube" style={{ "--fill": n ? `max(11px, ${(n / stages) * 100}%)` : "0" } as React.CSSProperties} />
              <span><b>{n}</b>{STAGE_LABEL[s]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
