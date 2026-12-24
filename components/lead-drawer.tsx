"use client";
import { Check, Copy, ExternalLink, Mail, Phone, RefreshCw, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { checkWebsite, deleteLead, getHistory, saveLead } from "@/app/actions";
import type { Lead, StageEvent } from "@/db/schema";
import { SITE_LABEL, SITE_STATUSES, STAGE_LABEL, STAGES } from "@/lib/constants";
import type { Move } from "./workspace";

const when = (d: Date) => new Date(d).toLocaleString("en-GB", { timeZone: "Europe/Riga", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
type Props = { lead?: Lead; onClose: () => void; onMove: Move; onOpen: (id: number) => void; say: (text: string) => void; children: ReactNode };

export function LeadDrawer({ lead, onClose, onMove, onOpen, say, children }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [history, setHistory] = useState<StageEvent[]>([]);
  const [copied, setCopied] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const [checking, startCheck] = useTransition();
  const [saving, startSave] = useTransition();
  const id = lead?.id, stage = lead?.stage;

  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal(); }, []);
  useEffect(() => {
    if (!id) return;
    let live = true;
    getHistory(id).then((h) => { if (live) setHistory(h); }, () => {});
    return () => { live = false; };
  }, [id, stage, lead?.updatedAt]);

  const copy = async (text: string) => {
    try { await navigator.clipboard.writeText(text); setCopied(text); setTimeout(() => setCopied(null), 1600); }
    catch { say("The browser blocked copying."); }
  };
  const save = (form: FormData) => startSave(async () => {
    try { const saved = await saveLead(id ?? null, form); say(`${form.get("name")} saved`); if (!id) onOpen(saved); }
    catch { say("Not saved. Check the fields and try again."); }
  });
  const input = (name: "phone" | "email" | "website" | "facebook" | "category" | "address", label: string) => (
    <label>{label}<input name={name} defaultValue={lead?.[name] ?? ""} /></label>
  );
  const contact = (value: string | null | undefined, Icon: typeof Phone, href: string) => value && (
    <li><a href={href}><Icon aria-hidden size={18} />{value}</a><button aria-label={`Copy ${value}`} onClick={() => copy(value)}>{copied === value ? <Check aria-hidden size={16} /> : <Copy aria-hidden size={16} />}</button></li>
  );

  return (
    <dialog ref={ref} className="drawer" aria-labelledby="lead-title" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) e.currentTarget.close(); }}>
      <div className="inner">
        <header>
          <div><h2 id="lead-title">{lead?.name ?? "New lead"}</h2>{lead && <p>{[lead.category, lead.address].filter(Boolean).join(", ")}</p>}</div>
          <button aria-label="Close" onClick={() => ref.current?.close()}><X aria-hidden size={20} /></button>
        </header>
        {lead && <>
          <div className="track" role="group" aria-label="Stage">
            {STAGES.map((s) => <button key={s} data-stage={s} aria-pressed={s === lead.stage} data-past={STAGES.indexOf(s) < STAGES.indexOf(lead.stage) && lead.stage !== "lost" && s !== "lost"} onClick={() => onMove(lead, s)}>{STAGE_LABEL[s]}</button>)}
          </div>
          <section className={`verdict ${lead.siteStatus}`} aria-live="polite">
            <h3><i className="dot" />{SITE_LABEL[lead.siteStatus]}</h3>
            {lead.findings.length > 0 && <ul>{lead.findings.map((f) => <li key={f}>{f}</li>)}</ul>}
            <p>{lead.siteCheckedAt ? `Checked ${when(lead.siteCheckedAt)}` : "No check has run yet"}</p>
            {lead.website && <div className="row">
              {/^https?:\/\//i.test(lead.website) && <a className="button" href={lead.website} target="_blank" rel="noreferrer"><ExternalLink aria-hidden size={16} />Open website</a>}
              <button disabled={checking} data-busy={checking} onClick={() => startCheck(async () => { try { const r = await checkWebsite(lead.id); say(!r ? "Nothing to check. Save the website first." : r.kept ? `${r.reason}. The earlier result stays.` : `${lead.name}: ${SITE_LABEL[r.status].toLowerCase()}`); } catch { say("The check did not finish. Try again."); } })}>
                <RefreshCw aria-hidden size={16} />{checking ? "Checking, up to 30 seconds" : "Check website now"}</button>
            </div>}
          </section>
          <ul className="contacts">
            {contact(lead.phone, Phone, `tel:${lead.phone}`)}{contact(lead.email, Mail, `mailto:${lead.email}`)}
            {lead.facebook && /^https?:\/\//i.test(lead.facebook) && <li><a href={lead.facebook} target="_blank" rel="noreferrer"><ExternalLink aria-hidden size={18} />Facebook page</a></li>}
          </ul>
        </>}
        {/* onSubmit, not action: React empties a form after its action, which would lose the text when a save fails. */}
        <form onSubmit={(e) => { e.preventDefault(); save(new FormData(e.currentTarget)); }}>
          <label className="wide">Notes<textarea name="notes" rows={4} defaultValue={lead?.notes ?? ""} placeholder="Who you spoke to, what they said" /></label>
          <label className="wide">Name<input name="name" required maxLength={200} defaultValue={lead?.name} /></label>
          {input("phone", "Phone")}{input("email", "Email")}{input("website", "Website")}
          <label>Website status<select name="siteStatus" key={lead?.siteStatus} defaultValue={lead?.siteStatus ?? "unchecked"}>{SITE_STATUSES.map((s) => <option key={s} value={s}>{SITE_LABEL[s]}</option>)}</select></label>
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
            try { await deleteLead(lead.id); say(`${lead.name} deleted`); onClose(); } catch { say("Not deleted. Try again."); }
          }}><Trash2 aria-hidden size={16} />{armed ? "Press again to delete for good" : "Delete lead"}</button>
        </section>}
      </div>
      {children}
    </dialog>
  );
}
