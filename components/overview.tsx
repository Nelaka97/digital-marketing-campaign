import { SITE_COLOR, SITE_LABEL, SITE_STATUSES, STAGE_LABEL, STAGES, type SiteStatus, type Stage } from "@/lib/constants";

const R = 28, ROUND = 2 * Math.PI * R;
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
          if (s === "unchecked" && !n && site !== s) return null; // gone once every business has an outcome
          return (
            <button key={s} className={s} aria-pressed={site === s} title={`${n} of ${sites} leads`} onClick={() => onSite(s)}>
              <span className="gauge">
                <svg viewBox="0 0 64 64" aria-hidden>
                  <defs><linearGradient id={`ring-${s}`}><stop stopColor={SITE_COLOR[s][1]} /><stop offset="1" stopColor={SITE_COLOR[s][2]} /></linearGradient></defs>
                  <circle className="rail" cx="32" cy="32" r={R} />
                  {n > 0 && <circle className="arc" cx="32" cy="32" r={R} stroke={`url(#ring-${s})`} strokeDasharray={`${(n / sites) * ROUND} ${ROUND}`} />}
                </svg>
                <b data-long={n > 9999 || undefined}>{n.toLocaleString("en-GB")}</b>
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
              <span><b>{n.toLocaleString("en-GB")}</b>{STAGE_LABEL[s]}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
