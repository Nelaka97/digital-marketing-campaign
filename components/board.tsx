"use client";
import { useState } from "react";
import type { Lead } from "@/db/schema";
import { SITE_LABEL, STAGE_LABEL, STAGES, type Stage } from "@/lib/constants";
import { StagePicker } from "./stage-picker";
import type { Move } from "./workspace";

export function Board({ leads, onMove, onOpen, onHover }: { leads: Lead[]; onMove: Move; onOpen: (id: number) => void; onHover: (id: number | null) => void }) {
  const [dragged, setDragged] = useState<Lead | null>(null);
  const [over, setOver] = useState<Stage | null>(null);
  const done = () => { setDragged(null); setOver(null); };
  return (
    <div className="board">
      {STAGES.map((s) => {
        const cards = leads.filter((l) => l.stage === s);
        return (
          <section key={s} id={`stage-${s}`} data-stage={s} aria-label={STAGE_LABEL[s]} data-over={over === s && dragged?.stage !== s}
            onDragOver={(e) => { if (dragged) { e.preventDefault(); setOver(s); } }}
            onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(null); }}
            onDrop={(e) => { e.preventDefault(); if (dragged) onMove(dragged, s); done(); }}>
            <h2>{STAGE_LABEL[s]}<b>{cards.length}</b></h2>
            <div className="cards">
              {cards.map((l) => (
                <article key={l.id} draggable data-dragged={dragged?.id === l.id}
                  onDragStart={(e) => { e.dataTransfer.setData("text/plain", l.name); e.dataTransfer.effectAllowed = "move"; setDragged(l); }} onDragEnd={done}
                  onPointerEnter={() => onHover(l.id)} onPointerLeave={() => onHover(null)}>
                  <button className="name" onClick={() => onOpen(l.id)}>{l.name}</button>
                  <p><i className={`dot ${l.siteStatus}`} />{SITE_LABEL[l.siteStatus]}</p>
                  <StagePicker lead={l} onMove={onMove} />
                </article>
              ))}
              {!cards.length && <p className="drop">Drop a lead here</p>}
            </div>
          </section>
        );
      })}
    </div>
  );
}
