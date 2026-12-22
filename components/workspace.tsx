"use client";
import { Columns3, List, MapPin, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useOptimistic, useRef, useState, useTransition } from "react";
import { setStage } from "@/app/actions";
import type { Lead } from "@/db/schema";
import { SITE_LABEL, SITE_STATUSES, STAGE_LABEL, STAGES, type SiteStatus, type Stage } from "@/lib/constants";
import { Board } from "./board";
import { CityMap } from "./city-map";
import { LeadDrawer } from "./lead-drawer";
import { LeadList } from "./lead-list";

export type Move = (lead: Lead, to: Stage) => void;
type Toast = { text: string; undo?: () => void };

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const count = <K extends string>(rows: Lead[], key: (l: Lead) => K) =>
  rows.reduce((m, l) => ({ ...m, [key(l)]: (m[key(l)] ?? 0) + 1 }), {} as Partial<Record<K, number>>);

export function Workspace({ leads: saved }: { leads: Lead[] }) {
  const [leads, patch] = useOptimistic(saved, (rows, p: { id: number; stage: Stage }) => rows.map((l) => (l.id === p.id ? { ...l, stage: p.stage } : l)));
  const [, start] = useTransition();
  const [view, setView] = useState<"list" | "board">("list");
  const [q, setQ] = useState("");
  const [site, setSite] = useState<SiteStatus | null>(null);
  const [stage, setStageFilter] = useState<Stage | null>(null);
  const [open, setOpen] = useState<number | "new" | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const search = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest("input,textarea,select");
      if ((e.key === "/" && !typing) || (e.key === "k" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); search.current?.focus(); }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const move: Move = useCallback((lead, to) => {
    if (lead.stage === to) return;
    const go = (from: Stage, next: Stage, undoable: boolean) => start(async () => {
      patch({ id: lead.id, stage: next });
      try {
        await setStage(lead.id, next);
        setToast({ text: `${lead.name} moved to ${STAGE_LABEL[next]}`, undo: undoable ? () => go(next, from, false) : undefined });
      } catch { setToast({ text: `${lead.name} was not moved. Try again.` }); }
    });
    go(lead.stage, to, true);
  }, [patch]);

  const found = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return leads.filter((l) => {
      if (!words.length) return true;
      const hay = fold([l.name, l.category, l.address, l.phone, l.email, l.website, l.notes].join(" "));
      return words.every((w) => hay.includes(w));
    });
  }, [leads, q]);
  const inStage = view === "list" && stage ? found.filter((l) => l.stage === stage) : found;
  const shown = site ? inStage.filter((l) => l.siteStatus === site) : inStage;
  const bySite = count(inStage, (l) => l.siteStatus);
  const byStage = count(site ? found.filter((l) => l.siteStatus === site) : found, (l) => l.stage);
  const current = typeof open === "number" ? leads.find((l) => l.id === open) : undefined;
  const filtered = !!(q || site || (stage && view === "list"));
  const clear = () => { setQ(""); setSite(null); setStageFilter(null); };

  const message = (
    <div className="toast" role="status" data-on={!!toast}>
      {toast && <>{toast.text}{toast.undo && <button className="link" onClick={toast.undo}>Undo</button>}<button aria-label="Dismiss" onClick={() => setToast(null)}><X aria-hidden size={16} /></button></>}
    </div>
  );

  return (
    <div className="app" data-view={view}>
      <header className="top">
        <h1><MapPin aria-hidden size={22} />Riga leads</h1>
        <label className="search">
          <Search aria-hidden size={18} />
          <input ref={search} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, street, phone or note" aria-label="Search leads" />
          <kbd aria-hidden>/</kbd>
        </label>
        <div className="switch" role="group" aria-label="View">
          <button aria-pressed={view === "list"} onClick={() => setView("list")}><List aria-hidden size={18} />List</button>
          <button aria-pressed={view === "board"} onClick={() => setView("board")}><Columns3 aria-hidden size={18} />Board</button>
        </div>
        <button className="primary" onClick={() => setOpen("new")}><Plus aria-hidden size={18} /><span>Add lead</span></button>
      </header>

      <section className="map-side" aria-label="Map of leads">
        <CityMap leads={shown} hover={hover} selected={current?.id ?? null} onHover={setHover} onOpen={setOpen} />
        <div className="legend" role="group" aria-label="Filter by website status">
          {SITE_STATUSES.map((s) => (
            <button key={s} aria-pressed={site === s} onClick={() => setSite(site === s ? null : s)}>
              <i className={`dot ${s}`} />{SITE_LABEL[s]}<b>{bySite[s] ?? 0}</b>
            </button>
          ))}
        </div>
      </section>

      <main>
        {view === "list" && (
          <div className="stages" role="group" aria-label="Filter by stage">
            <button aria-pressed={!stage} onClick={() => setStageFilter(null)}>All<b>{Object.values(byStage).reduce((a, b) => a + b, 0)}</b></button>
            {STAGES.map((s) => <button key={s} aria-pressed={stage === s} onClick={() => setStageFilter(stage === s ? null : s)}>{STAGE_LABEL[s]}<b>{byStage[s] ?? 0}</b></button>)}
          </div>
        )}
        {filtered && <p className="result">{shown.length} of {leads.length} leads <button className="link" onClick={clear}>Clear filters</button></p>}
        {!leads.length ? (
          <div className="empty"><h2>No leads yet</h2><p>Add one by hand, or import a file with npm run import.</p><button className="primary" onClick={() => setOpen("new")}>Add lead</button></div>
        ) : view === "board" ? (
          <Board leads={shown} onMove={move} onOpen={setOpen} onHover={setHover} />
        ) : shown.length ? (
          <LeadList leads={shown} hover={hover} selected={current?.id ?? null} onHover={setHover} onOpen={setOpen} onMove={move} />
        ) : (
          <div className="empty"><h2>Nothing matches</h2><p>Try fewer words or another website status.</p><button onClick={clear}>Clear filters</button></div>
        )}
        <footer>Business data from Overture Maps. Map data © OpenStreetMap contributors. Confirm details before contacting anyone.</footer>
      </main>

      {open === "new" || current ? (
        // The open drawer is a modal, so a message has to sit inside it to be seen and clicked.
        <LeadDrawer key={open} lead={current} onClose={() => setOpen(null)} onMove={move} onOpen={setOpen} say={(text) => setToast({ text })}>{message}</LeadDrawer>
      ) : message}
    </div>
  );
}
