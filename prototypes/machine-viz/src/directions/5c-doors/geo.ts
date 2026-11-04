// Geometry, all in screen pixels: where each machine's panel sits, where each
// state's dot is, where tokens sit, and where a token's doors open around it.
// Positions scale with the screen; text and doors stay a fixed, readable size.
import type { Row, Scenario, World } from "../../model/types";
import { machinesOn, manifest } from "../../model/world";
import { type Dir, type EdgeGeom, type MachineLayout, type Pt } from "./layout";
import { doorsFor, formatSpan, tokenId, type Door, type SB, type Tone } from "./sandbox";

export const C = {
  paper: "#f6f5f2",
  panel: "#fbfaf8",
  frame: "#ece9e4",
  edge: "#cdc8c1",
  text: "#36322e",
  muted: "#8b857d",
  faint: "#bdb8b1",
  dot: "#d6d1ca",
  ink: "#26231f",
  ok: "#2f8a62",
  okSoft: "#eef7f2",
  no: "#c4472f",
  noSoft: "#fcf1ee",
  time: "#6b5bd6",
  timeSoft: "#ece9fb",
};
export const MONO = 'ui-monospace, "SF Mono", Menlo, monospace';
export const toneColor: Record<Tone, string> = { ok: C.ok, guard: C.no, order: C.no, sender: C.muted, timer: C.time };

export type PanelGeo = { machine: string; table: string; x: number; y: number; w: number; h: number; top: number; layout: MachineLayout; head: string; sub?: string };
export type Geo = { panels: PanelGeo[]; s: number; ox: number; oy: number; W: number; H: number; track: { x0: number; x1: number; y: number } };

const HEAD = 30;
const GAP = 22;
export const TRACK_H = 70;

/**
 * Flows every panel (the entity's machines, then its related tables') into
 * rows, trying each machine left-to-right and top-down, and keeps whichever
 * mix lets the whole picture be drawn biggest. Doors need air around a token,
 * so the padding is generous.
 */
export function arrange(tables: string[], layouts: Record<string, Record<Dir, MachineLayout>>, scenario: Scenario, W: number, H: number): Geo {
  const pad = 40;
  const availW = W - pad * 2, availH = H - TRACK_H - pad - 24;
  const items = tables.flatMap((table) => {
    const ms = machinesOn(scenario, table).filter((m) => layouts[m.name]);
    const type = scenario.entities.find((e) => e.table === table);
    return ms.map((m, i) => ({ machine: m.name, table, head: i === 0 ? (type?.singular ?? table) : "", sub: ms.length > 1 ? m.name : undefined }));
  });
  const flow = (dirs: Dir[], width: number) => {
    const panels: PanelGeo[] = [];
    let x = 0, y = 0, rowH = 0, maxW = 0;
    items.forEach((it, i) => {
      const l = layouts[it.machine][dirs[i]];
      const w = l.w, h = l.h + HEAD;
      if (x > 0 && x + w > width) {
        y += rowH + GAP;
        x = 0;
        rowH = 0;
      }
      panels.push({ ...it, x, y, w, h, top: HEAD, layout: l });
      x += w + GAP;
      maxW = Math.max(maxW, x - GAP);
      rowH = Math.max(rowH, h);
    });
    return { panels, w: maxW, h: y + rowH };
  };
  let best: { s: number; panels: PanelGeo[]; w: number; h: number; downs: number } | undefined;
  const n = items.length;
  for (let mask = 0; mask < 1 << n; mask++) {
    const dirs = items.map((_, i) => ((mask >> i) & 1 ? "DOWN" : "RIGHT") as Dir);
    const downs = dirs.filter((d) => d === "DOWN").length;
    for (let s = 1.25; s >= 0.4; s -= 0.025) {
      const f = flow(dirs, availW / s);
      if (f.w * s <= availW && f.h * s <= availH) {
        if (!best || s > best.s + 0.04 || (s > best.s - 0.001 && downs < best.downs)) best = { s, panels: f.panels, w: f.w, h: f.h, downs };
        break;
      }
    }
  }
  if (!best) {
    const f = flow(items.map(() => "RIGHT"), availW / 0.4);
    best = { s: 0.4, panels: f.panels, w: f.w, h: f.h, downs: 0 };
  }
  // Spare width goes between panels, so one machine's doors don't spill into the next.
  const rows = [...new Set(best.panels.map((p) => p.y))];
  for (const y of rows) {
    const inRow = best.panels.filter((p) => p.y === y);
    if (inRow.length < 2) continue;
    const rowW = inRow[inRow.length - 1].x + inRow[inRow.length - 1].w;
    const extra = Math.min(160 / best.s, (availW / best.s - rowW) / (inRow.length - 1));
    if (extra > 0) inRow.forEach((p, i) => (p.x += extra * i));
    best.w = Math.max(best.w, ...inRow.map((p) => p.x + p.w));
  }
  const oy = pad + Math.max(0, (availH - best.h * best.s) / 2) * 0.6;
  return { panels: best.panels, s: best.s, ox: pad + Math.max(0, (availW - best.w * best.s) / 2), oy, W, H, track: { x0: 150, x1: W - 48, y: H - TRACK_H / 2 - 6 } };
}

// ---------- screen positions ----------

export const panelOf = (geo: Geo, machine: string) => geo.panels.find((p) => p.machine === machine);

/** A panel's box on screen (the card under its states). */
export function panelBox(geo: Geo, p: PanelGeo) {
  return { x: geo.ox + p.x * geo.s, y: geo.oy + (p.y + p.top) * geo.s, w: p.w * geo.s, h: (p.h - p.top) * geo.s, titleY: geo.oy + p.y * geo.s };
}

/** The state's dot. */
export function dotOf(geo: Geo, p: PanelGeo, kind: string): Pt | undefined {
  const n = p.layout.nodes[kind];
  if (!n) return;
  return { x: geo.ox + (p.x + n.x + n.w / 2) * geo.s, y: geo.oy + (p.y + p.top + n.y + n.h / 2 - 6) * geo.s };
}

export function edgePts(geo: Geo, p: PanelGeo, e: EdgeGeom): Pt[] {
  return e.points.map((q) => ({ x: geo.ox + (p.x + q.x) * geo.s, y: geo.oy + (p.y + p.top + q.y) * geo.s }));
}

export function labelAt(geo: Geo, p: PanelGeo, e: EdgeGeom): Pt | undefined {
  if (!e.label) return;
  return { x: geo.ox + (p.x + e.label.x + e.label.w / 2) * geo.s, y: geo.oy + (p.y + p.top + e.label.y + e.label.h / 2) * geo.s };
}

// ---------- tokens ----------

export const pillWidth = (name: string, ring: boolean, max = 14) => Math.ceil(Math.min(name.length, max) * 6.5 + 22 + (ring ? 15 : 0));
export const shortName = (name: string, max = 14) => (name.length > max ? name.slice(0, max - 1) + "…" : name);

/** `compact`: a crowded state shows each token as a round chip with its initial. */
export type Placed = { x: number; y: number; w: number; compact?: boolean };

export function placeTokens(sb: SB, view: World, geo: Geo): Map<string, Placed> {
  const out = new Map<string, Placed>();
  for (const p of geo.panels) {
    const byKind = new Map<string, Row[]>();
    for (const r of Object.values(view.rows).sort((a, b) => a.createdAt - b.createdAt || a._id.localeCompare(b._id))) {
      const k = r.states[p.machine]?.kind;
      if (!k) continue;
      const tid = tokenId(r._id, p.machine);
      if (sb.pose?.tokenId === tid) {
        out.set(tid, { x: sb.pose.x, y: sb.pose.y, w: pillWidth(r.name, !!r.timers[p.machine]?.length) });
        continue;
      }
      byKind.set(k, [...(byKind.get(k) ?? []), r]);
    }
    for (const [k, rows] of byKind) {
      const at = dotOf(geo, p, k);
      if (!at) continue;
      const ws = rows.map((r) => pillWidth(r.name, !!r.timers[p.machine]?.length));
      const total = ws.reduce((a, b) => a + b, 0) + 4 * (rows.length - 1);
      const room = p.layout.nodes[k].w * geo.s + 40;
      if (total <= room || rows.length === 1) {
        let x = at.x - total / 2;
        rows.forEach((r, i) => {
          out.set(tokenId(r._id, p.machine), { x: x + ws[i] / 2, y: at.y, w: ws[i] });
          x += ws[i] + 4;
        });
      } else {
        const cw = 24;
        const step = Math.min(cw + 4, (room - cw) / (rows.length - 1));
        const span = cw + step * (rows.length - 1);
        rows.forEach((r, i) => out.set(tokenId(r._id, p.machine), { x: at.x - span / 2 + cw / 2 + i * step, y: at.y, w: cw, compact: true }));
      }
    }
  }
  return out;
}

// ---------- doors ----------

export const DOOR_H = 26;

export type PlacedDoor = Door & { x: number; y: number; w: number; suffix?: string; machine: string; rowId: string; tokenId: string; from: string };

/** People who send events to this machine, so a door names its role only when there's more than one. */
function roles(scenario: Scenario, machine: string): string[] {
  const m = manifest(scenario, machine);
  const names = new Set(scenario.manifests.map((x) => x.name));
  return [...new Set(m.events.map((e) => e.from).filter((f) => f !== "server" && !names.has(f)))];
}

function suffixOf(world: World, machine: string, d: Door): string | undefined {
  if (d.kind === "link") return d.by;
  if (d.kind === "timer") return d.dueAt !== undefined ? (d.dueAt <= world.now ? "due" : formatSpan(d.dueAt - world.now)) : undefined;
  if (d.kind === "person" && roles(world.scenario, machine).length > 1) return d.by;
  return undefined;
}

export const doorWidth = (event: string, suffix?: string) => Math.ceil(11 + 13 + 6 + event.length * 6.95 + (suffix ? suffix.length * 5.9 + 7 : 0) + 12);

const doorCache = new WeakMap<World, Map<string, PlacedDoor[]>>();

/**
 * Opens a token's doors around it. Each door starts on the ray toward the
 * state it leads to, so the way you drag is the way the map goes; loops sit
 * in the widest gap. Then overlapping doors are fanned apart, and any still
 * touching step outward.
 */
export function placedDoors(geo: Geo, sb: SB, rowId: string, machine: string): PlacedDoor[] {
  let byWorld = doorCache.get(sb.world);
  if (!byWorld) doorCache.set(sb.world, (byWorld = new Map()));
  const key = `${rowId}:${machine}:${sb.off.join(",")}:${geo.W}x${geo.H}`;
  const hit = byWorld.get(key);
  if (hit) return hit;
  const tid = tokenId(rowId, machine);
  const p = panelOf(geo, machine);
  const at = placeTokens({ ...sb, pose: undefined }, sb.world, geo).get(tid);
  const from = sb.world.rows[rowId]?.states[machine]?.kind;
  const doors = p && at && from ? doorsFor(sb, rowId, machine) : [];
  const items = doors.map((d) => {
    const suffix = suffixOf(sb.world, machine, d);
    const dest = d.to ? dotOf(geo, p!, d.to) : undefined;
    return { d, suffix, w: doorWidth(d.event, suffix) + (d.to === null ? 12 : 0), ang: dest ? Math.atan2(dest.y - at!.y, dest.x - at!.x) : NaN, extra: 0 };
  });
  // Loops (and anything without a direction) go in the widest gap between the others.
  const fixed = items.filter((i) => !Number.isNaN(i.ang)).map((i) => i.ang).sort((a, b) => a - b);
  const loose = items.filter((i) => Number.isNaN(i.ang));
  if (loose.length) {
    let gapStart = -Math.PI / 2 - Math.PI, gapLen = Math.PI * 2;
    if (fixed.length) {
      gapLen = -1;
      fixed.forEach((a, i) => {
        const b = i + 1 < fixed.length ? fixed[i + 1] : fixed[0] + Math.PI * 2;
        if (b - a > gapLen) {
          gapLen = b - a;
          gapStart = a;
        }
      });
    }
    loose.forEach((it, i) => (it.ang = gapStart + (gapLen * (i + 1)) / (loose.length + 1)));
  }
  // Keep clear of the token and the state's name under it.
  const ex = Math.max(at?.w ?? 60, (from?.length ?? 0) * 7) / 2 + 10;
  const pos = (it: (typeof items)[number]) => {
    const ux = Math.cos(it.ang), uy = Math.sin(it.ang);
    const ey = uy > 0 ? 34 : 17;
    const hw = it.w / 2, hh = DOOR_H / 2;
    const r = Math.min(Math.abs(ux) > 1e-3 ? (ex + hw) / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-3 ? (ey + hh) / Math.abs(uy) : Infinity) + 12 + it.extra;
    return { x: at!.x + ux * r, y: at!.y + uy * r };
  };
  const overlap = (a: (typeof items)[number], b: (typeof items)[number]) => {
    const pa = pos(a), pb = pos(b);
    return Math.abs(pa.x - pb.x) < (a.w + b.w) / 2 + 6 && Math.abs(pa.y - pb.y) < DOOR_H + 5;
  };
  for (let iter = 0; iter < 160; iter++) {
    let moved = false;
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        if (!overlap(items[i], items[j])) continue;
        let diff = items[j].ang - items[i].ang;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const dir = diff === 0 ? (i % 2 ? 1 : -1) : Math.sign(diff);
        items[i].ang -= dir * 0.025;
        items[j].ang += dir * 0.025;
        moved = true;
      }
    if (!moved) break;
  }
  for (let i = 0; i < items.length; i++) for (let t = 0; t < 12 && items.slice(0, i).some((o) => overlap(o, items[i])); t++) items[i].extra += 10;
  const yMax = geo.H - TRACK_H - 14 - DOOR_H / 2;
  const out: PlacedDoor[] = items.map((it) => {
    const q = pos(it);
    return {
      ...it.d,
      suffix: it.suffix,
      w: it.w,
      x: Math.max(it.w / 2 + 6, Math.min(geo.W - it.w / 2 - 6, q.x)),
      y: Math.max(DOOR_H / 2 + 6, Math.min(yMax, q.y)),
      machine,
      rowId,
      tokenId: tid,
      from: from!,
    };
  });
  byWorld.set(key, out);
  return out;
}
