"use client";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Lead } from "@/db/schema";
import { SITE_LABEL } from "@/lib/constants";
import base from "@/lib/riga-map.json";

const [W, S, E, N] = base.bounds;
const at = (l: Lead) => (l.lat === null || l.lng === null ? null : { x: ((l.lng - W) / (E - W)) * 1000, y: ((N - l.lat) / (N - S)) * base.height });
const HOME = { x: 452, y: 630, zoom: 2.3 };
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

type Props = { leads: Lead[]; hover: number | null; selected: number | null; onHover: (id: number | null) => void; onOpen: (id: number) => void };

export function CityMap({ leads, hover, selected, onHover, onOpen }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [size, setSize] = useState({ w: 520, h: 700 });
  const [cam, setCam] = useState(HOME);
  const scale = (size.w / 1000) * cam.zoom; // screen pixels per map unit

  const zoomAt = (factor: number, px = size.w / 2, py = size.h / 2) => setCam((c) => {
    const zoom = clamp(c.zoom * factor, 1, 40);
    const k = 1000 / size.w, dx = (px - size.w / 2) * k, dy = (py - size.h / 2) * k;
    return { zoom, x: c.x + dx / c.zoom - dx / zoom, y: c.y + dy / c.zoom - dy / zoom };
  });
  const zoomRef = useRef(zoomAt);
  useEffect(() => { zoomRef.current = zoomAt; });

  useEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    // React's wheel listener is passive, and zooming has to stop the page from scrolling.
    const wheel = (e: WheelEvent) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomRef.current(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top); };
    ro.observe(el);
    el.addEventListener("wheel", wheel, { passive: false });
    return () => { ro.disconnect(); el.removeEventListener("wheel", wheel); };
  }, []);

  const places = useMemo(() => leads.flatMap((l) => { const p = at(l); return p ? [{ l, ...p }] : []; }), [leads]);
  const focus = places.find((p) => p.l.id === (hover ?? selected));
  const sx = (x: number) => (x - cam.x) * scale + size.w / 2, sy = (y: number) => (y - cam.y) * scale + size.h / 2;
  const layer = (p: (typeof places)[number]) => (p === focus ? 2 : p.l.siteStatus === "ok" || p.l.siteStatus === "unchecked" ? 0 : 1);
  const tip = focus && { x: sx(focus.x), y: sy(focus.y) };
  const tipIn = tip && tip.x > 0 && tip.y > 0 && tip.x < size.w && tip.y < size.h;

  return (
    <div className="map" ref={box}
      onPointerDown={(e) => { if (e.button === 0 && !(e.target as Element).closest("button,.pin")) { drag.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        const dx = (e.clientX - d.x) / scale, dy = (e.clientY - d.y) / scale;
        drag.current = { x: e.clientX, y: e.clientY };
        setCam((c) => ({ ...c, x: clamp(c.x - dx, 0, 1000), y: clamp(c.y - dy, 0, base.height) }));
      }}
      onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
      <svg width={size.w} height={size.h} role="img" aria-label={`${places.length} leads on a map of Riga. The list has the same leads.`}>
        <defs>
          {/* Land is a dot grid that keeps its size on screen and moves with the map. */}
          <pattern id="land" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform={`translate(${sx(0) % 9} ${sy(0) % 9})`}><circle className="land" cx="4.5" cy="4.5" r="1.1" /></pattern>
          <linearGradient id="river" gradientUnits="userSpaceOnUse" x1="300" y1="0" x2="700" y2={base.height}><stop stopColor="#1583c9" /><stop offset=".5" stopColor="#3550d6" /><stop offset="1" stopColor="#5a2fc4" /></linearGradient>
        </defs>
        <rect width={size.w} height={size.h} fill="url(#land)" />
        <g transform={`translate(${size.w / 2 - cam.x * scale} ${size.h / 2 - cam.y * scale}) scale(${scale})`}>
          <path className="water" d={base.water} />
          <path className="roads" d={base.roads} />
        </g>
        {/* Drawn last is on top: the focused pin, then every opportunity. */}
        {[...places].sort((a, b) => layer(a) - layer(b)).map((p) => (
          <g key={p.l.id} className={`pin ${p.l.siteStatus}`} data-on={p === focus} transform={`translate(${sx(p.x)} ${sy(p.y)})`}
            onPointerEnter={() => onHover(p.l.id)} onPointerLeave={() => onHover(null)} onClick={() => onOpen(p.l.id)}>
            <circle className="glow" r="17" /><circle className="core" r="6" />
          </g>
        ))}
      </svg>
      {tip && tipIn && <div className="tip" style={{ left: clamp(tip.x, 110, Math.max(110, size.w - 110)), top: tip.y }} data-below={tip.y < 90}><b>{focus.l.name}</b>{SITE_LABEL[focus.l.siteStatus]}</div>}
      <div className="zoom">
        <button aria-label="Zoom in" onClick={() => zoomAt(1.6)}><Plus aria-hidden size={18} /></button>
        <button aria-label="Zoom out" onClick={() => zoomAt(1 / 1.6)}><Minus aria-hidden size={18} /></button>
        <button aria-label="Reset the map" onClick={() => setCam(HOME)}><RotateCcw aria-hidden size={16} /></button>
      </div>
    </div>
  );
}
