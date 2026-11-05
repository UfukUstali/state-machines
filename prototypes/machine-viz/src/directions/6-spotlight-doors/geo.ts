// Geometry, all in screen pixels: where each machine's panel sits, where each
// state's box is, where tokens sit inside them, and where a token's doors open
// around its state. Positions scale with the screen; text, tokens and doors
// stay a fixed, readable size. Doors never leave their panel: they start on
// the ray toward the state they lead to, fan apart, then get nudged inward.
import type { Row, Scenario, World } from "../../model/types";
import { machinesOn, manifest } from "../../model/world";
import type { Dir, EdgeGeom, MachineLayout, Pt } from "./layout";
import { doorsFor, formatSpan, tokenId, type Door, type SB, type Tone } from "./sandbox";

export const C = {
  paper: "#f6f5f2",
  panel: "#ffffff",
  frame: "#e9e6e1",
  node: "#fbfaf8",
  nodeLine: "#d3cec7",
  text: "#36322e",
  muted: "#8b857d",
  faint: "#b3aea7",
  ink: "#26231f",
  ok: "#2f8a62",
  okSoft: "#eef7f2",
  no: "#c4472f",
  noSoft: "#fcf1ee",
  time: "#6b5bd6",
  timeSoft: "#ece9fb",
  /** Where the token has been. */
  warm: "#d9a25f",
  /** Arrows into a hovered state. */
  inward: "#4f7aa6",
};
export const MONO = 'ui-monospace, "SF Mono", Menlo, monospace';
export const toneInk: Record<Tone, string> = { ok: C.ink, guard: C.no, order: C.no, sender: C.faint, timer: C.time };

export type Rect = { x: number; y: number; w: number; h: number };
/** `top` and `layoutX`: where the machine's layout starts inside the panel (below the heading, after the air). */
export type PanelGeo = { machine: string; table: string; x: number; y: number; w: number; h: number; top: number; layoutX: number; layout: MachineLayout; head: string; sub?: string };
export type Geo = { panels: PanelGeo[]; s: number; ox: number; oy: number; W: number; H: number; track: { x0: number; x1: number; y: number } };

const HEAD = 30;
const GAP = 24;
export const TRACK_H = 70;

/**
 * Flows every panel (the entity's machines, then its related tables') into
 * rows, trying each machine left-to-right and top-down, and keeps whichever
 * mix lets the whole picture be drawn biggest. Spare width goes between
 * panels, so one machine's doors have room.
 */
export function arrange(tables: string[], layouts: Record<string, Record<Dir, MachineLayout>>, scenario: Scenario, W: number, H: number): Geo {
  const pad = 30;
  const availW = W - pad * 2, availH = H - TRACK_H - pad - 16;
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
      panels.push({ ...it, x, y, w, h, top: HEAD, layoutX: 0, layout: l });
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
    for (let s = 1.05; s >= 0.4; s -= 0.025) {
      const f = flow(dirs, availW / s);
      if (f.w * s <= availW && f.h * s <= availH) {
        // Left-to-right unless top-down buys real size.
        if (!best || s > best.s + 0.04 || (s > best.s - 0.001 && downs < best.downs)) best = { s, panels: f.panels, w: f.w, h: f.h, downs };
        break;
      }
    }
  }
  if (!best) {
    const f = flow(items.map(() => "RIGHT"), availW / 0.4);
    best = { s: 0.4, panels: f.panels, w: f.w, h: f.h, downs: 0 };
  }
  // Spare room becomes air inside the panels, so doors have somewhere to
  // open without covering the states next door: first above and below each
  // row, then at each panel's sides, then between panels.
  const rowsY = [...new Set(best.panels.map((p) => p.y))];
  const padY = Math.min(84, Math.max(0, availH - best.h * best.s) / rowsY.length / 2) / best.s;
  let shiftY = 0;
  for (const y of rowsY) {
    const inRow = best.panels.filter((p) => p.y === y);
    const rowH = Math.max(...inRow.map((p) => p.h));
    for (const p of inRow) {
      p.y += shiftY;
      p.top += padY + (rowH - p.h) / 2;
      p.h = rowH + padY * 2;
    }
    shiftY += padY * 2;
    const rowW = inRow[inRow.length - 1].x + inRow[inRow.length - 1].w;
    const free = availW / best.s - rowW;
    const padX = Math.min(56 / best.s, Math.max(0, free) / (inRow.length * 2 + Math.max(0, inRow.length - 1)));
    inRow.forEach((p, i) => {
      p.x += padX * (2 * i) + padX * i;
      p.w += padX * 2;
      p.layoutX = padX;
    });
    const rowW2 = inRow[inRow.length - 1].x + inRow[inRow.length - 1].w;
    const extra = inRow.length > 1 ? Math.min(120 / best.s, (availW / best.s - rowW2) / (inRow.length - 1)) : 0;
    if (extra > 0) inRow.forEach((p, i) => (p.x += extra * i));
    best.w = Math.max(best.w, ...inRow.map((p) => p.x + p.w));
  }
  best.h += shiftY;
  const oy = pad + Math.max(0, (availH - best.h * best.s) / 2) * 0.5;
  return { panels: best.panels, s: best.s, ox: pad + Math.max(0, (availW - best.w * best.s) / 2), oy, W, H, track: { x0: 150, x1: W - 48, y: H - TRACK_H / 2 - 6 } };
}

// ---------- screen positions ----------

export const panelOf = (geo: Geo, machine: string) => geo.panels.find((p) => p.machine === machine);

/** A point in a panel's layout space (below its heading), on screen. */
export function toScreen(geo: Geo, p: PanelGeo, q: Pt): Pt {
  return { x: geo.ox + (p.x + p.layoutX + q.x) * geo.s, y: geo.oy + (p.y + p.top + q.y) * geo.s };
}

/** The panel's card on screen (under its heading). */
export function panelBox(geo: Geo, p: PanelGeo): Rect & { titleY: number } {
  return { x: geo.ox + p.x * geo.s, y: geo.oy + (p.y + HEAD) * geo.s, w: p.w * geo.s, h: (p.h - HEAD) * geo.s, titleY: geo.oy + p.y * geo.s };
}

export function nodeRect(geo: Geo, p: PanelGeo, kind: string): Rect | undefined {
  const n = p.layout.nodes[kind];
  if (!n) return;
  const a = toScreen(geo, p, n);
  return { x: a.x, y: a.y, w: n.w * geo.s, h: n.h * geo.s };
}

export const center = (r: Rect): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export function edgePts(geo: Geo, p: PanelGeo, e: EdgeGeom): Pt[] {
  return e.points.map((q) => toScreen(geo, p, q));
}

/** Where a state's name sits: centred, or up top when a token is inside. */
export function nameY(geo: Geo, r: Rect, occupied: boolean): number {
  return occupied ? r.y + Math.max(14, 18 * geo.s) : r.y + r.h / 2 + 4.5;
}

/** Where a token sits in a state: the lower half of its box. A pill may overhang the box a little rather than lose its name. */
export function slotOf(geo: Geo, p: PanelGeo, kind: string): (Pt & { room: number }) | undefined {
  const r = nodeRect(geo, p, kind);
  if (!r) return;
  // Clear of the name's descenders, overhanging the box's bottom edge a touch when it's small.
  return { x: r.x + r.w / 2, y: Math.max(nameY(geo, r, true) + 16, r.y + r.h - 16), room: r.w + 14 };
}

// ---------- tokens ----------

export const pillWidth = (name: string, ring: boolean, max = 14) => Math.ceil(Math.min(name.length, max) * 6.5 + 22 + (ring ? 15 : 0));
export const shortName = (name: string, max = 14) => (name.length > max ? name.slice(0, max - 1) + "…" : name);

/** `compact`: a crowded state shows each token as a round chip with its initial. */
export type Placed = { x: number; y: number; w: number; compact?: boolean; label?: string };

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
      const at = slotOf(geo, p, k);
      if (!at) continue;
      const ws = rows.map((r) => pillWidth(r.name, !!r.timers[p.machine]?.length));
      const total = ws.reduce((a, b) => a + b, 0) + 4 * (rows.length - 1);
      if (rows.length === 1 && ws[0] > at.room) {
        // One long name in a narrow state: shorten it to fit.
        const r = rows[0];
        const ring = !!r.timers[p.machine]?.length;
        const max = Math.max(3, Math.floor((at.room - 22 - (ring ? 15 : 0)) / 6.5));
        out.set(tokenId(r._id, p.machine), { x: at.x, y: at.y, w: pillWidth(r.name, ring, max), label: shortName(r.name, max) });
      } else if (total <= at.room || rows.length === 1) {
        let x = at.x - total / 2;
        rows.forEach((r, i) => {
          out.set(tokenId(r._id, p.machine), { x: x + ws[i] / 2, y: at.y, w: ws[i] });
          x += ws[i] + 4;
        });
      } else {
        // Too many for name pills: round chips side by side, overlapping only if they must.
        const cw = 22;
        const step = Math.min(cw + 3, (at.room - cw) / (rows.length - 1));
        const span = cw + step * (rows.length - 1);
        rows.forEach((r, i) => out.set(tokenId(r._id, p.machine), { x: at.x - span / 2 + cw / 2 + i * step, y: at.y, w: cw, compact: true }));
      }
    }
  }
  return out;
}

// ---------- doors ----------

export const DOOR_H = 26;

export type PlacedDoor = Door & {
  x: number;
  y: number;
  w: number;
  suffix?: string;
  machine: string;
  rowId: string;
  tokenId: string;
  from: string;
  /** The token's slot in the state it leads to, for the drag corridor. */
  dest?: Pt;
};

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

export const doorWidth = (event: string, suffix?: string, loop?: boolean) => Math.ceil(11 + 13 + 6 + event.length * 6.95 + (suffix ? suffix.length * 5.9 + 7 : 0) + 12 + (loop ? 12 : 0));

const doorCache = new WeakMap<World, Map<string, PlacedDoor[]>>();

/**
 * Opens a token's doors around its state. Each starts on the ray from the
 * state's centre toward the state it leads to, so the way you drag is the way
 * the map goes; stay-put doors take the widest gap. Then overlapping doors
 * fan apart, and everything is nudged inside the panel and off the box.
 */
export function placedDoors(geo: Geo, sb: SB, rowId: string, machine: string): PlacedDoor[] {
  let byWorld = doorCache.get(sb.world);
  if (!byWorld) doorCache.set(sb.world, (byWorld = new Map()));
  const key = `${rowId}:${machine}:${sb.off.join(",")}:${geo.W}x${geo.H}`;
  const hit = byWorld.get(key);
  if (hit) return hit;
  const tid = tokenId(rowId, machine);
  const p = panelOf(geo, machine);
  const from = sb.world.rows[rowId]?.states[machine]?.kind;
  const box = p && from ? nodeRect(geo, p, from) : undefined;
  const doors = p && box && from ? doorsFor(sb, rowId, machine) : [];
  if (!p || !box || !from) {
    byWorld.set(key, []);
    return [];
  }
  const c = center(box);
  const items = doors.map((d) => {
    const suffix = suffixOf(sb.world, machine, d);
    const destBox = d.to ? nodeRect(geo, p, d.to) : undefined;
    const dc = destBox ? center(destBox) : undefined;
    return { d, suffix, w: doorWidth(d.event, suffix, d.to === null), ang: dc ? Math.atan2(dc.y - c.y, dc.x - c.x) : NaN, extra: 0, x: 0, y: 0, dest: d.to ? slotOf(geo, p, d.to) : undefined };
  });
  // Stay-put doors (and anything without a direction) go in the widest gap between the others.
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
  // Just outside the box, on its ray.
  const ex = box.w / 2 + 12, ey = box.h / 2 + 11;
  const pos = (it: (typeof items)[number]) => {
    const ux = Math.cos(it.ang), uy = Math.sin(it.ang);
    const hw = it.w / 2, hh = DOOR_H / 2;
    const r = Math.min(Math.abs(ux) > 1e-3 ? (ex + hw) / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-3 ? (ey + hh) / Math.abs(uy) : Infinity) + it.extra;
    return { x: c.x + ux * r, y: c.y + uy * r };
  };
  const overlap = (a: (typeof items)[number], b: (typeof items)[number]) => {
    const pa = pos(a), pb = pos(b);
    return Math.abs(pa.x - pb.x) < (a.w + b.w) / 2 + 6 && Math.abs(pa.y - pb.y) < DOOR_H + 4;
  };
  // Fan apart: overlapping neighbours turn away from each other a little at a time.
  for (let iter = 0; iter < 140; iter++) {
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
  for (const it of items) Object.assign(it, pos(it));

  // Inside the panel (or the canvas, for a panel narrower than a door), off
  // the token's own box, and off each other: push apart along whichever axis
  // overlaps least, then clamp again.
  const pb = panelBox(geo, p);
  const inset = 6;
  const clamp = (it: (typeof items)[number]) => {
    const lo = Math.max(pb.x + inset, 4) + it.w / 2, hi = Math.min(pb.x + pb.w - inset, geo.W - 4) - it.w / 2;
    it.x = lo <= hi ? Math.max(lo, Math.min(hi, it.x)) : (lo + hi) / 2;
    const top = pb.y + inset + DOOR_H / 2, bottom = Math.min(pb.y + pb.h - inset, geo.H - TRACK_H - 6) - DOOR_H / 2;
    it.y = Math.max(top, Math.min(bottom, it.y));
  };
  // What a door mustn't cover: its own state, the states the doors lead to,
  // and any state with a token in it. Ghost states may sit under a door.
  const keep = new Set<string>([from, ...doors.flatMap((d) => (d.to ? [d.to] : []))]);
  for (const r of Object.values(sb.world.rows)) if (r.states[machine]) keep.add(r.states[machine].kind);
  const obstacles = [...keep].flatMap((k) => {
    const r = nodeRect(geo, p, k);
    return r ? [{ c: center(r), w: r.w, h: r.h }] : [];
  });
  const start = p.layout.nodes.start;
  if (start) obstacles.push({ c: toScreen(geo, p, { x: start.x + start.w / 2, y: start.y + start.h / 2 }), w: 30, h: 26 });
  for (let iter = 0; iter < 120; iter++) {
    let moved = false;
    items.forEach(clamp);
    for (const it of items)
      for (const o of obstacles) {
        const ox = it.w / 2 + o.w / 2 + 7 - Math.abs(it.x - o.c.x);
        const oy = DOOR_H / 2 + o.h / 2 + 7 - Math.abs(it.y - o.c.y);
        if (ox > 0 && oy > 0) {
          const dy = (it.y > o.c.y || (it.y === o.c.y && Math.sin(it.ang) >= 0) ? 1 : -1) * (oy + 0.5);
          // Against the panel's top or bottom there's no room to move up or down: slide sideways instead.
          const roomY = it.y + dy >= pb.y + inset + DOOR_H / 2 - 0.5 && it.y + dy <= Math.min(pb.y + pb.h - inset, geo.H - TRACK_H - 6) - DOOR_H / 2 + 0.5;
          if (oy <= ox && roomY) it.y += dy;
          else it.x += (it.x > o.c.x || (it.x === o.c.x && Math.cos(it.ang) >= 0) ? 1 : -1) * (ox + 0.5);
          moved = true;
        }
      }
    for (let i = 0; i < items.length; i++)
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i], b = items[j];
        const ox = (a.w + b.w) / 2 + 6 - Math.abs(a.x - b.x);
        const oy = DOOR_H + 4 - Math.abs(a.y - b.y);
        if (ox <= 0 || oy <= 0) continue;
        if (oy <= ox) {
          const dir = Math.sign(b.y - a.y) || (Math.sin(b.ang) >= Math.sin(a.ang) ? 1 : -1);
          a.y -= (dir * (oy + 0.5)) / 2;
          b.y += (dir * (oy + 0.5)) / 2;
        } else {
          const dir = Math.sign(b.x - a.x) || (Math.cos(b.ang) >= Math.cos(a.ang) ? 1 : -1);
          a.x -= (dir * (ox + 0.5)) / 2;
          b.x += (dir * (ox + 0.5)) / 2;
        }
        moved = true;
      }
    if (!moved) break;
  }
  items.forEach(clamp);

  const out: PlacedDoor[] = items.map((it) => ({
    ...it.d,
    suffix: it.suffix,
    w: it.w,
    x: it.x,
    y: it.y,
    machine,
    rowId,
    tokenId: tid,
    from,
    dest: it.dest,
  }));
  byWorld.set(key, out);
  return out;
}
