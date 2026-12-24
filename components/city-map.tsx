"use client";
import { Minus, Plus, RotateCcw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LeadRow } from "@/lib/leads";
import { CITY_MAP, SITE_COLOR, SITE_LABEL, SITE_STATUSES, type SiteStatus } from "@/lib/constants";

type Base = { bounds: number[]; height: number; view: number[]; water: string; roads: string; land?: string };
type Camera = { x: number; y: number; zoom: number };
export type Pin = [id: number, lat: number, lng: number, status: number];
type Props = {
  city?: string; pins: Pin[]; cityCounts?: Record<string, number>; names: Map<number, LeadRow>; hover: number | null; selected: number | null;
  onHover: (id: number | null) => void; onOpen: (id: number) => void; onCity: (city: string) => void;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const QUIET = new Set<SiteStatus>(["ok", "unchecked", "closed", "unclear"]);
const loaded = new Map<string, Promise<Base>>();
const load = (slug: string) => {
  const p = loaded.get(slug) ?? fetch(`/maps/${slug}.json`).then((r) => { if (!r.ok) throw new Error("No map"); return r.json() as Promise<Base>; });
  loaded.set(slug, p);
  p.catch(() => loaded.delete(slug));
  return p;
};

/** The base map is SVG and the pins are drawn on a canvas, so tens of thousands of them still pan smoothly. */
export function CityMap({ city, pins, cityCounts, names, hover, selected, onHover, onOpen, onCity }: Props) {
  const slug = city ? CITY_MAP[city] ?? "latvia" : "latvia";
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const drag = useRef<{ x: number; y: number; moved: number } | null>(null);
  const [size, setSize] = useState({ w: 520, h: 700 });
  const [shown, setShown] = useState<{ slug: string; base: Base } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [cam, setCam] = useState<Camera | null>(null);
  const base = shown?.slug === slug ? shown.base : null;

  useEffect(() => {
    let live = true;
    load(slug).then((b) => { if (live) { setShown({ slug, base: b }); setCam(null); setFailed(null); } }, () => { if (live) setFailed(slug); });
    return () => { live = false; };
  }, [slug]);

  const height = base?.height ?? 1000;
  const fit = Math.max(1, (size.h / height) / (size.w / 1000)); // the farthest zoom that shows no edge
  const start = useMemo<Camera>(() => {
    if (!base) return { x: 500, y: 500, zoom: 1 };
    const [W, S, E, N] = base.bounds, [w, s, e, n] = base.view;
    const units = Math.max((e - w) / (E - W) * 1000, ((n - s) / (N - S)) * base.height * (size.w / size.h));
    return { x: ((w + e) / 2 - W) / (E - W) * 1000, y: (N - (s + n) / 2) / (N - S) * base.height, zoom: Math.max(fit, 960 / units) };
  }, [base, fit, size]);
  const wish = cam ?? start, zoom = Math.max(wish.zoom, fit);
  const halfW = 500 / zoom, halfH = size.h / 2 / ((size.w / 1000) * zoom);
  const cx = clamp(wish.x, halfW, 1000 - halfW), cy = clamp(wish.y, halfH, Math.max(halfH, height - halfH));
  const scale = (size.w / 1000) * zoom; // screen pixels per map unit
  const sx = useCallback((x: number) => (x - cx) * scale + size.w / 2, [cx, scale, size.w]);
  const sy = useCallback((y: number) => (y - cy) * scale + size.h / 2, [cy, scale, size.h]);

  const zoomAt = (factor: number, px = size.w / 2, py = size.h / 2) => {
    const next = clamp(zoom * factor, fit, 60), k = 1000 / size.w, dx = (px - size.w / 2) * k, dy = (py - size.h / 2) * k;
    setCam({ zoom: next, x: cx + dx / zoom - dx / next, y: cy + dy / zoom - dy / next });
  };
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

  const project = useMemo(() => {
    const [W, S, E, N] = base?.bounds ?? [0, 0, 1, 1];
    return (lat: number, lng: number) => ({ x: ((lng - W) / (E - W)) * 1000, y: ((N - lat) / (N - S)) * height });
  }, [base, height]);
  // Drawn last is on top, so every opportunity goes above the rest.
  const places = useMemo(() => (base ? pins.map(([id, lat, lng, s]) => ({ id, status: SITE_STATUSES[s], ...project(lat, lng) })) : [])
    .sort((a, b) => Number(QUIET.has(b.status)) - Number(QUIET.has(a.status))), [pins, project, base]);
  const focusId = hover ?? selected;
  const focus = focusId === null ? undefined : places.find((p) => p.id === focusId);
  const crowd = clamp(Math.sqrt(400 / Math.max(places.length, 1)) * Math.sqrt(zoom / fit), 0.4, 1); // many pins far out are smaller

  useEffect(() => {
    const c = canvas.current, g = c?.getContext("2d");
    if (!c || !g) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== size.w * dpr || c.height !== size.h * dpr) { c.width = size.w * dpr; c.height = size.h * dpr; }
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, size.w, size.h);
    const dot = (x: number, y: number, r: number, color: string, alpha = 1) => { g.globalAlpha = alpha; g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
    const inView = places.flatMap((p) => { const x = sx(p.x), y = sy(p.y); return x > -20 && y > -20 && x < size.w + 20 && y < size.h + 20 ? [{ p, x, y }] : []; });
    if (crowd > 0.75) for (const { p, x, y } of inView) if (!QUIET.has(p.status)) dot(x, y, 15 * crowd, SITE_COLOR[p.status][0], 0.2);
    for (const { p, x, y } of inView) {
      const r = (QUIET.has(p.status) ? 5 : 6) * crowd;
      dot(x, y, r + 1.2 * crowd, "#1e1838");
      dot(x, y, r, SITE_COLOR[p.status][0]);
    }
    if (focus) { const x = sx(focus.x), y = sy(focus.y); dot(x, y, 26, SITE_COLOR[focus.status][0], 0.42); dot(x, y, 11, "#fff"); dot(x, y, 8.5, SITE_COLOR[focus.status][0]); }
    g.globalAlpha = 1;
  }, [places, focus, sx, sy, size, crowd]);

  const nearest = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    let best: number | null = null, d = 12 ** 2;
    for (const p of places) { const q = (sx(p.x) - px) ** 2 + (sy(p.y) - py) ** 2; if (q <= d) { d = q; best = p.id; } }
    return best;
  };
  const tip = focus && { x: sx(focus.x), y: sy(focus.y) };
  const tipIn = tip && tip.x > 0 && tip.y > 0 && tip.x < size.w && tip.y < size.h;
  const middles = useMemo(() => {
    if (slug !== "latvia") return [];
    return Object.keys(cityCounts ?? {}).filter((c) => CITY_MAP[c]).map((c) => ({ c, n: cityCounts![c] })).sort((a, b) => b.n - a.n);
  }, [slug, cityCounts]);
  const [spots, setSpots] = useState<Record<string, { lat: number; lng: number }>>({});
  useEffect(() => {
    let live = true;
    for (const { c } of middles) if (!spots[c]) load(CITY_MAP[c]).then((b) => { if (live) setSpots((s) => ({ ...s, [c]: { lng: (b.view[0] + b.view[2]) / 2, lat: (b.view[1] + b.view[3]) / 2 } })); }, () => {});
    return () => { live = false; };
  }, [middles, spots]);

  // The biggest city keeps its place. A label that would cover another moves up or down, and gives way when there is no room.
  const labels: { c: string; n: number; x: number; y: number }[] = [];
  if (base && zoom < fit * 6) for (const { c, n } of middles) {
    const at = spots[c] && project(spots[c].lat, spots[c].lng), wide = 8 * c.length + 62;
    if (!at || sx(at.x) < -40 || sx(at.x) > size.w + 40) continue;
    const x = clamp(sx(at.x), wide / 2 + 6, size.w - wide / 2 - 6);
    const y = [0, 38, -38, 76, -76].map((d) => sy(at.y) + d).find((y) => labels.every((l) => Math.abs(l.y - y) > 35 || Math.abs(l.x - x) > (wide + 8 * l.c.length + 62) / 2));
    if (y !== undefined) labels.push({ c, n, x, y });
  }

  return (
    <div className="map" ref={box} data-over={hover !== null}
      onPointerDown={(e) => { if (e.button === 0 && !(e.target as Element).closest("button")) { drag.current = { x: e.clientX, y: e.clientY, moved: 0 }; e.currentTarget.setPointerCapture(e.pointerId); } }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) { if (e.pointerType === "mouse") { const id = (e.target as Element).closest("button") ? null : nearest(e); if (id !== hover) onHover(id); } return; }
        const dx = e.clientX - d.x, dy = e.clientY - d.y;
        drag.current = { x: e.clientX, y: e.clientY, moved: d.moved + Math.abs(dx) + Math.abs(dy) };
        setCam({ zoom, x: cx - dx / scale, y: cy - dy / scale });
      }}
      onPointerUp={(e) => { const d = drag.current; drag.current = null; if (d && d.moved < 5) { const id = nearest(e); if (id !== null) onOpen(id); } }}
      onPointerCancel={() => { drag.current = null; }} onPointerLeave={() => { if (!drag.current) onHover(null); }}>
      <svg width={size.w} height={size.h} role="img" aria-label={`${pins.length} leads on a map of ${city ?? "Latvia"}. The list has the same leads.`}>
        <defs>
          {/* Land is a dot grid that keeps its size on screen and moves with the map. */}
          <pattern id="land" width="9" height="9" patternUnits="userSpaceOnUse" patternTransform={`translate(${sx(0) % 9} ${sy(0) % 9})`}><circle className="land" cx="4.5" cy="4.5" r="1.1" /></pattern>
          <linearGradient id="river" gradientUnits="userSpaceOnUse" x1="300" y1="0" x2="700" y2={height}><stop stopColor="#1583c9" /><stop offset=".5" stopColor="#3550d6" /><stop offset="1" stopColor="#5a2fc4" /></linearGradient>
        </defs>
        {!base?.land && <rect width={size.w} height={size.h} fill="url(#land)" />}
        {base && <g transform={`translate(${size.w / 2 - cx * scale} ${size.h / 2 - cy * scale}) scale(${scale})`}>
          {base.land && <path className="country" d={base.land} />}
          <path className="water" d={base.water} />
          <path className="roads" d={base.roads} />
        </g>}
      </svg>
      <canvas ref={canvas} aria-hidden style={{ width: size.w, height: size.h }} />
      {labels.map(({ c, n, x, y }) => <button key={c} className="city" style={{ left: x, top: y }} onClick={() => onCity(c)}>{c}<b>{n.toLocaleString("en-GB")}</b></button>)}
      {failed === slug && <p className="nomap">The map did not load. The list still works.</p>}
      {tip && tipIn && <div className="tip" style={{ left: clamp(tip.x, 110, Math.max(110, size.w - 110)), top: tip.y }} data-below={tip.y < 90}><b>{names.get(focus.id)?.name ?? "Open to see the name"}</b>{SITE_LABEL[focus.status]}</div>}
      <div className="zoom">
        <button aria-label="Zoom in" onClick={() => zoomAt(1.6)}><Plus aria-hidden size={18} /></button>
        <button aria-label="Zoom out" onClick={() => zoomAt(1 / 1.6)}><Minus aria-hidden size={18} /></button>
        <button aria-label="Reset the map" onClick={() => setCam(null)}><RotateCcw aria-hidden size={16} /></button>
      </div>
    </div>
  );
}
