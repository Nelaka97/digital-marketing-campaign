"use client";
import { useEffect, useState } from "react";
import type { LeadRow } from "@/lib/leads";
import { SITE_LABEL, STAGE_LABEL, STAGES, type Stage } from "@/lib/constants";
import { StagePicker } from "./stage-picker";
import type { Move } from "./workspace";

const PAGE = 40;
type Props = { query: string; version: number; counts: Record<string, number>; onMove: Move; onOpen: (id: number) => void; onHover: (id: number | null) => void; onRows: (rows: LeadRow[]) => void };

/** Each column loads its own first cards, and more on request. "version" changes after every edit, which loads them again. */
export function Board({ query, version, counts, onMove, onOpen, onHover, onRows }: Props) {
  const [columns, setColumns] = useState<Partial<Record<Stage, LeadRow[]>>>({});
  const [failed, setFailed] = useState(false);
  const [dragged, setDragged] = useState<LeadRow | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const done = () => { setDragged(null); setOver(null); };
  const get = async (s: Stage, offset: number, limit = PAGE, signal?: AbortSignal) => {
    const r = await fetch(`/api/leads?${query}&stage=${s}&offset=${offset}&limit=${limit}`, { signal });
    if (!r.ok) throw new Error("Not loaded");
    const { rows } = await r.json() as { rows: LeadRow[] };
    onRows(rows);
    return rows;
  };
  useEffect(() => {
    const stop = new AbortController();
    Promise.all(STAGES.map(async (s) => [s, await get(s, 0, PAGE, stop.signal)] as const))
      .then((c) => { setColumns(Object.fromEntries(c)); setFailed(false); }, () => { if (!stop.signal.aborted) setFailed(true); });
    return () => stop.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new query or an edit should load the columns again
  }, [query, version]);
  const move: Move = (lead, to) => {
    setColumns((c) => ({ ...c, [lead.stage]: c[lead.stage]?.filter((l) => l.id !== lead.id), [to]: [{ ...lead, stage: to }, ...(c[to] ?? []).filter((l) => l.id !== lead.id)] }));
    onMove(lead, to);
  };
  return (
    <div className="board">
      {STAGES.map((s) => {
        const cards = columns[s] ?? [], n = counts[s] ?? 0;
        return (
          <section key={s} id={`stage-${s}`} data-stage={s} aria-label={STAGE_LABEL[s]} data-over={over === s && dragged?.stage !== s}
            onDragOver={(e) => { if (dragged) { e.preventDefault(); setOver(s); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
            onDrop={(e) => { e.preventDefault(); if (dragged && dragged.stage !== s) move(dragged, s); done(); }}>
            <h2>{STAGE_LABEL[s]}<b>{n.toLocaleString("en-GB")}</b></h2>
            <div className="cards">
              {cards.map((l) => (
                <article key={l.id} draggable data-dragged={dragged?.id === l.id}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", l.name); e.dataTransfer.effectAllowed = "move"; setDragged(l); }} onDragEnd={done}
                  onPointerEnter={() => onHover(l.id)} onPointerLeave={() => onHover(null)}>
                  <button className="name" onClick={() => onOpen(l.id)}>{l.name}</button>
                  <p><i className={`dot ${l.siteStatus}`} />{SITE_LABEL[l.siteStatus]}</p>
                  <StagePicker lead={l} onMove={move} />
                </article>
              ))}
              {!cards.length && <p className="drop">{failed ? "Not loaded. Reload the page." : n ? "Loading" : "Drop a lead here"}</p>}
              {cards.length > 0 && cards.length < n && <button onClick={() => get(s, cards.length).then((more) => setColumns((c) => {
                const have = new Set(c[s]?.map((l) => l.id)); return { ...c, [s]: [...(c[s] ?? []), ...more.filter((l) => !have.has(l.id))] }; }), () => setFailed(true))}>Show {Math.min(PAGE, n - cards.length)} more</button>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
