"use client";
import { Columns3, List, MapPin, Plus, Search, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { setStage } from "@/app/actions";
import type { Counts, Filters as Values, LeadRow } from "@/lib/leads";
import { STAGE_LABEL, type Stage } from "@/lib/constants";
import { Board } from "./board";
import { CityMap, type Pin } from "./city-map";
import { Filters } from "./filters";
import { LeadDrawer } from "./lead-drawer";
import { LeadList } from "./lead-list";
import { Overview } from "./overview";

export type Move = (lead: LeadRow, to: Stage) => void;
type Toast = { text: string; undo?: () => void };
type Loaded = { query: string; rows: LeadRow[]; counts: Counts; pins: Pin[] };
const PAGE = 60;
const toQuery = (f: Values) => new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();

export function Workspace({ start }: { start: Values }) {
  const [filters, setFilters] = useState<Values>(start);
  const [typed, setTyped] = useState(start.q ?? "");
  const [view, setView] = useState<"list" | "board">("list");
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState(0);
  const [open, setOpen] = useState<number | "new" | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [names, setNames] = useState<Map<number, LeadRow>>(new Map());
  const search = useRef<HTMLInputElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const loadingMore = useRef(false);

  const query = toQuery(view === "board" ? { ...filters, stage: undefined } : filters);
  const change = useCallback((f: Partial<Values>) => setFilters((old) => ({ ...old, ...f })), []);
  const learn = useCallback((rows: LeadRow[]) => setNames((m) => { const next = new Map(m); for (const r of rows) next.set(r.id, r); return next; }), []);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);

  // Search waits for a pause in typing.
  useEffect(() => { const t = setTimeout(() => change({ q: typed.trim() || undefined }), 220); return () => clearTimeout(t); }, [typed, change]);

  const latest = useRef<Loaded | null>(null);
  useEffect(() => { latest.current = data; }, [data]);
  useEffect(() => {
    const stop = new AbortController();
    history.replaceState(null, "", query ? `?${query}` : location.pathname);
    // After an edit the list keeps its length, so the page does not jump.
    const have = latest.current?.query === query ? latest.current.rows.length : 0;
    fetch(`/api/leads?${query}&with=all&limit=${Math.min(200, Math.max(PAGE, have))}`, { signal: stop.signal })
      .then(async (r) => { if (!r.ok) throw new Error("Not loaded"); return r.json() as Promise<Omit<Loaded, "query">>; })
      .then((d) => { setData((old) => ({ ...d, query, rows: old?.query === query ? [...d.rows, ...old.rows.slice(d.rows.length).filter((l) => !d.rows.some((r) => r.id === l.id))] : d.rows })); learn(d.rows); setFailed(false); },
        () => { if (!stop.signal.aborted) setFailed(true); });
    return () => stop.abort();
  }, [query, version, learn]);

  const loadMore = useCallback(async () => {
    const d = latest.current;
    if (!d || loadingMore.current || d.rows.length >= d.counts.shown) return;
    loadingMore.current = true;
    try {
      const r = await fetch(`/api/leads?${d.query}&offset=${d.rows.length}&limit=${PAGE}`);
      if (!r.ok) throw new Error("Not loaded");
      const { rows } = await r.json() as { rows: LeadRow[] };
      learn(rows);
      setData((now) => { if (now?.query !== d.query) return now; const have = new Set(now.rows.map((l) => l.id)); return { ...now, rows: [...now.rows, ...rows.filter((l) => !have.has(l.id))] }; });
    } catch { setToast({ text: "The next leads did not load. Try again." }); }
    finally { loadingMore.current = false; }
  }, [learn]);
  const rowCount = data?.rows.length ?? 0;
  useEffect(() => {
    if (!more.current) return;
    const io = new IntersectionObserver((e) => { if (e[0].isIntersecting) loadMore(); }, { rootMargin: "600px" });
    io.observe(more.current);
    return () => io.disconnect();
  }, [loadMore, rowCount, view]);

  // The map knows only ids, so a pin asks for its name when the pointer rests on it.
  useEffect(() => {
    if (hover === null || names.has(hover)) return;
    const stop = new AbortController();
    const t = setTimeout(() => fetch(`/api/leads?id=${hover}`, { signal: stop.signal }).then((r) => r.json()).then((d) => { if (d.rows) learn(d.rows); }, () => {}), 60);
    return () => { clearTimeout(t); stop.abort(); };
  }, [hover, names, learn]);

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
    const go = async (from: Stage, next: Stage, undoable: boolean) => {
      const show = (stage: Stage) => { setData((d) => d && { ...d, rows: d.rows.map((l) => (l.id === lead.id ? { ...l, stage } : l)) }); learn([{ ...lead, stage }]); };
      show(next);
      try {
        await setStage(lead.id, next);
        setToast({ text: `${lead.name} moved to ${STAGE_LABEL[next]}`, undo: undoable ? () => go(next, from, false) : undefined });
      } catch { show(from); setToast({ text: `${lead.name} was not moved. Try again.` }); }
      refresh();
    };
    go(lead.stage, to, true);
  }, [learn, refresh]);

  const counts = data?.counts, rows = data?.rows ?? [], pins = useMemo(() => data?.pins ?? [], [data?.pins]);
  const current = typeof open === "number" ? open : null;
  const filtered = !!(filters.q || filters.site || filters.city || filters.sector || (filters.stage && view === "list"));
  const clear = () => { setTyped(""); setFilters({}); };
  const message = (
    <div className="toast" role="status" data-on={!!toast}>
      {toast && <>{toast.text}{toast.undo && <button className="link" onClick={toast.undo}>Undo</button>}<button aria-label="Dismiss" onClick={() => setToast(null)}><X aria-hidden size={16} /></button></>}
    </div>
  );

  return (
    <div className="app" data-view={view}>
      <header className="top">
        <h1><i><MapPin aria-hidden size={20} /></i>Latvia leads</h1>
        <label className="search">
          <Search aria-hidden size={18} />
          <input ref={search} type="search" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search name, street, phone or note" aria-label="Search leads" />
          <kbd aria-hidden>/</kbd>
        </label>
        <Filters filters={filters} counts={counts ?? null} onChange={change} />
        <div className="switch" role="group" aria-label="View">
          <button aria-pressed={view === "list"} onClick={() => setView("list")}><List aria-hidden size={18} />List</button>
          <button aria-pressed={view === "board"} onClick={() => setView("board")}><Columns3 aria-hidden size={18} />Board</button>
        </div>
        <button className="primary" onClick={() => setOpen("new")}><Plus aria-hidden size={18} /><span>Add lead</span></button>
      </header>

      <Overview bySite={counts?.site ?? {}} byStage={counts?.stage ?? {}} site={filters.site && filters.site !== "leads" ? filters.site : null} stage={view === "list" ? filters.stage ?? null : null}
        onSite={(s) => change({ site: filters.site === s ? undefined : s })}
        onStage={(s) => {
          if (view === "list") change({ stage: filters.stage === s ? undefined : s });
          else document.getElementById(`stage-${s}`)?.scrollIntoView({ inline: "start", block: "nearest", behavior: "smooth" });
        }} />

      <section className="map-side" aria-label="Map of leads">
        <CityMap city={filters.city} pins={pins} cityCounts={counts?.city} names={names} hover={hover} selected={current} onHover={setHover} onOpen={setOpen} onCity={(city) => change({ city })} />
      </section>

      <main aria-busy={!data}>
        {filtered && counts && <p className="result">{counts.shown.toLocaleString("en-GB")} of {counts.total.toLocaleString("en-GB")} leads <button className="link" onClick={clear}>Clear filters</button></p>}
        {failed ? (
          <div className="empty"><h2>The leads did not load</h2><p>Check that the database is running, then try again.</p><button className="primary" onClick={refresh}>Try again</button></div>
        ) : !data || !counts ? <div className="empty"><p>Loading leads</p></div>
        : !counts.total ? (
          <div className="empty"><h2>No leads yet</h2><p>Add one by hand, or import a file with npm run import.</p><button className="primary" onClick={() => setOpen("new")}>Add lead</button></div>
        ) : view === "board" ? (
          <Board query={query} version={version} counts={counts.stage} onMove={move} onOpen={setOpen} onHover={setHover} onRows={learn} />
        ) : rows.length ? <>
          <LeadList leads={rows} hover={hover} selected={current} withCity={!filters.city} onHover={setHover} onOpen={setOpen} onMove={move} />
          {rows.length < counts.shown && <button ref={more} className="more" onClick={loadMore}>Show more leads</button>}
        </> : (
          <div className="empty"><h2>Nothing matches</h2><p>Try fewer words, another city or another website status.</p><button onClick={clear}>Clear filters</button></div>
        )}
        <footer>Business data from Overture Maps. Map data © OpenStreetMap contributors. Confirm details before contacting anyone.</footer>
      </main>

      {open !== null ? (
        // The open drawer is a modal, so a message has to sit inside it to be seen and clicked.
        <LeadDrawer key={open} id={open === "new" ? null : open} start={filters} onClose={() => setOpen(null)} onMove={move} onOpen={setOpen} onChange={refresh} say={(text) => setToast({ text })}>{message}</LeadDrawer>
      ) : message}
    </div>
  );
}
