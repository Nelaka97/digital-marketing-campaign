"use client";
import { Check, Copy, ExternalLink, Mail, Map, Phone, RefreshCw, Trash2, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { checkWebsite, deleteLead, loadLead, saveLead } from "@/app/actions";
import type { Lead, StageEvent } from "@/db/schema";
import { CITY_NAMES, SECTOR_LABEL, SECTORS, SITE_LABEL, SITE_STATUSES, STAGE_LABEL, STAGES, type Stage } from "@/lib/constants";
import type { LeadRow } from "@/lib/leads";
import { grade } from "@/lib/strength";
import type { Filters } from "@/lib/leads";
import { place } from "./lead-list";
import type { Move } from "./workspace";

const when = (d: Date) => new Date(d).toLocaleString("en-GB", { timeZone: "Europe/Riga", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
type Props = {
  id: number | null; /** Filters in use, which fill in the city and category of a new lead. */ start: Filters;
  onClose: () => void; onMove: Move; onOpen: (id: number) => void; onChange: () => void; say: (text: string) => void; children: ReactNode;
};
/** A plain search link made from our own data. Nothing is read from Google Maps. */
const googleMaps = (l: Lead) => `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: [l.name, l.address, l.city, "Latvia"].filter(Boolean).join(", ") })}`;

export function LeadDrawer({ id, start, onClose, onMove, onOpen, onChange, say, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [lead, setLead] = useState<(Lead & Pick<LeadRow, "finding" | "strength" | "signs" | "institution">) | undefined>();
  const [history, setHistory] = useState<StageEvent[]>([]);
  const [missing, setMissing] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [checking, startCheck] = useTransition();
  const [saving, startSave] = useTransition();

  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  const reload = useCallback(async () => {
    if (!id) return;
    try {
      const r = await loadLead(id);
      if (!r) return setMissing("This lead was deleted.");
      setLead(r.lead); setHistory(r.history);
    } catch { setMissing("This lead did not load. Close it and try again."); }
  }, [id]);
  useEffect(() => { reload(); }, [reload]);
  const changed = async () => { onChange(); await reload(); };
  const move = async (to: Stage) => { if (!lead) return; setLead({ ...lead, stage: to }); onMove(lead, to); };

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(null), 1600); }
    catch { say("The browser blocked copying."); }
  };
  const save = (form: FormData) => startSave(async () => {
    try { const saved = await saveLead(id ?? null, form); say(`${form.get("name")} saved`); if (id) await changed(); else { onChange(); onOpen(saved); } }
    catch { say("Not saved. Check the fields and try again."); }
  });
  const input = (name: "phone" | "email" | "website" | "facebook" | "activity" | "category" | "address", label: string) => (
    <label>{label}<input name={name} defaultValue={lead?.[name] ?? ""} /></label>
  );
  const contact = (value: string | null | undefined, Icon: typeof Phone, href: string) => value && (
    <li><a href={href}><Icon aria-hidden size={18} />{value}</a><button aria-label={`Copy ${value}`} onClick={() => copy(value)}>{copied === value ? <Check aria-hidden size={16} /> : <Copy aria-hidden size={16} />}</button></li>
  );

  if (id && !lead) return (
    <dialog ref={ref} className="drawer" aria-label="Lead" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="inner"><header><p>{missing ?? "Loading"}</p><button aria-label="Close" onClick={() => ref.current?.close()}><X aria-hidden size={20} /></button></header></div>{children}
    </dialog>
  );
  return (
    <dialog ref={ref} className="drawer" aria-labelledby="lead-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="inner">
        <header>
          <div><h2 id="lead-title">{lead?.name ?? "New lead"}</h2>{lead && <p>{place(lead)}{lead.branches > 1 && `. ${lead.branches} addresses`}</p>}</div>
          <button aria-label="Close" onClick={() => ref.current?.close()}><X aria-hidden size={20} /></button>
        </header>
        {lead && <>
          <div className="track" role="group" aria-label="Stage">
            {STAGES.map((s) => <button key={s} data-stage={s} aria-pressed={s === lead.stage} data-past={STAGES.indexOf(s) < STAGES.indexOf(lead.stage) && lead.stage !== "lost" && s !== "lost"} onClick={() => move(s)}>{STAGE_LABEL[s]}</button>)}
          </div>
          <section className={`verdict ${lead.siteStatus}`} aria-live="polite">
            <h3><i className="dot" />{SITE_LABEL[lead.siteStatus]}{grade(lead) && <em className="grade" data-grade={grade(lead)}>{grade(lead)}</em>}</h3>
            {lead.active !== null && <p><b>{lead.active ? "Seen active" : "No sign of activity"}</b>{lead.activity && `: ${lead.activity}`}</p>}
            {lead.active === null && lead.siteStatus === "down" && <p><b>Check that it is still open</b>, for example on its Facebook page, and note it below.</p>}
            {lead.findings.length > 0 && <ul>{lead.findings.map((f) => <li key={f}>{f}</li>)}</ul>}
            <p>{lead.siteCheckedAt ? `Checked ${when(lead.siteCheckedAt)}` : "No check has run yet"}{lead.siteByHand && ". Set by a person, so automatic checks leave it alone"}{lead.confidence !== null && lead.confidence < 0.7 && ". The map data is not sure that this business is still open"}</p>
            <div className="row">
              <a className="button" href={googleMaps(lead)} target="_blank" rel="noreferrer"><Map aria-hidden size={16} />Open in Google Maps</a>
              {lead.website && /^https?:\/\//i.test(lead.website) && <a className="button" href={lead.website} target="_blank" rel="noreferrer"><ExternalLink aria-hidden size={16} />Open website</a>}
              {lead.website && <button disabled={checking} data-busy={checking} onClick={() => startCheck(async () => { try { const r = await checkWebsite(lead.id); await changed(); say(!r ? "Nothing to check. Save the website first." : r.kept ? `${r.reason}. The earlier result stays.` : `${lead.name}: ${SITE_LABEL[r.status].toLowerCase()}`); } catch { say("The check did not finish. Try again."); } })}>
                <RefreshCw aria-hidden size={16} />{checking ? "Checking, up to a minute" : "Check website now"}</button>}
            </div>
          </section>
          <ul className="contacts">
            {contact(lead.phone, Phone, `tel:${lead.phone}`)}{contact(lead.email, Mail, `mailto:${lead.email}`)}
            {lead.facebook && /^https?:\/\//i.test(lead.facebook) && <li><a href={lead.facebook} target="_blank" rel="noreferrer"><ExternalLink aria-hidden size={18} />Facebook page</a></li>}
          </ul>
        </>}
        {/* onSubmit, not action: React empties a form after its action, which would lose the text when a save fails. */}
        <form key={lead?.updatedAt.toString()} onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget)); }}>
          <label className="wide">Notes<textarea name="notes" rows={4} defaultValue={lead?.notes ?? ""} placeholder="Who you spoke to, what they said" /></label>
          <label className="wide">Name<input name="name" required maxLength={200} defaultValue={lead?.name} /></label>
          {input("phone", "Phone")}{input("email", "Email")}{input("website", "Website")}
          <label>Website status<select name="siteStatus" key={lead?.siteStatus} defaultValue={lead?.siteStatus ?? "unchecked"}>{SITE_STATUSES.map((s) => <option key={s} value={s}>{SITE_LABEL[s]}</option>)}</select></label>
          <label>Still in business<select name="active" defaultValue={lead?.active == null ? "" : lead.active ? "yes" : "no"}><option value="">Not looked at</option><option value="yes">Active</option><option value="no">No sign of activity</option></select></label>
          {input("activity", "Last sign of activity")}
          <label>City<select name="city" defaultValue={(lead ? lead.city : start.city) ?? ""}><option value="">None</option>{[...new Set([...CITY_NAMES, ...(lead?.city ? [lead.city] : [])])].map((c) => <option key={c}>{c}</option>)}</select></label>
          <label>Category<select name="sector" defaultValue={(lead ? lead.sector : start.sector) ?? ""}><option value="">None</option>{SECTORS.map((k) => <option key={k} value={k}>{SECTOR_LABEL[k]}</option>)}</select></label>
          {input("category", "Type")}{input("address", "Address")}<div className="wide">{input("facebook", "Facebook")}</div>
          <button className="primary" disabled={saving}>{saving ? "Saving" : "Save lead"}</button>
        </form>
        {lead && <section className="history">
          <h3>History</h3>
          <ol>
            <li>Added from {lead.source}<time>{when(lead.createdAt)}</time></li>
            {history.map((h) => <li key={h.id}>{h.from && `${STAGE_LABEL[h.from]} to `}{STAGE_LABEL[h.to]}<time>{when(h.at)}</time></li>)}
          </ol>
          <button className="danger" onClick={async () => {
            if (!armed) return setArmed(true);
            try { await deleteLead(lead.id); say(`${lead.name} deleted`); onChange(); onClose(); } catch { say("Not deleted. Try again."); }
          }}><Trash2 aria-hidden size={16} />{armed ? "Press again to delete for good" : "Delete lead"}</button>
        </section>}
      </div>
      {children}
    </dialog>
  );
}
