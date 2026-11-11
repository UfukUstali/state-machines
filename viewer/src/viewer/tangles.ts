// What makes a drawing hard to read, counted: arrows crossing, running behind
// boxes, running along one line or tight beside each other, and arrows with no
// clear spot for their name. The layout uses it to choose between orders of its
// states (layout.ts), and measure.ts reports it with the doors.
//
// Arrows that share a port (a bus into one state, arrows joining one run) meet
// by design, so they aren't counted against each other.
import type { Edge, Layout, Pt } from "./layout";
import { human } from "./words";

export type Tangles = { crossings: number; throughBoxes: number; overlaps: number; tight: number; unnamed: number };
export type Rect = { l: number; t: number; r: number; b: number };
type Seg = [Pt, Pt];

export const segs = (poly: Pt[]): Seg[] => poly.slice(1).map((p, i) => [poly[i], p] as Seg).filter(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y) > 0.01);
const near = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y) < 1;
/** Two arrows that leave from one port or arrive at one: a bus, or a join. They're meant to meet. */
export const sharePort = (a: Edge, b: Edge) => near(a.poly[0], b.poly[0]) || near(a.poly[a.poly.length - 1], b.poly[b.poly.length - 1]);

/** Where two segments cross, if they do, not counting touching ends (a turn's corner counts once). */
export function cross([a, b]: Seg, [c, d]: Seg) {
  const [rx, ry, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return false;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  return t > 1e-6 && t <= 1 && u > 1e-6 && u <= 1;
}

/** How far two segments run together within `apart` of each other (0 if they don't, or aren't parallel). */
function together([a, b]: Seg, [c, d]: Seg, lo: number, hi: number) {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const [ux, uy] = [(b.x - a.x) / len, (b.y - a.y) / len];
  const len2 = Math.hypot(d.x - c.x, d.y - c.y);
  if (Math.abs(ux * (d.y - c.y) / len2 - uy * (d.x - c.x) / len2) > 0.12) return 0;
  const off = (p: Pt) => Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux);
  const gap = Math.max(off(c), off(d));
  if (gap >= hi || Math.min(off(c), off(d)) < lo) return 0;
  const along = (p: Pt) => (p.x - a.x) * ux + (p.y - a.y) * uy;
  const [p, q] = [along(c), along(d)].sort((m, n) => m - n);
  return Math.max(0, Math.min(len, q) - Math.max(0, p));
}

/** Whether a segment passes through a rectangle's inside. */
export function hitsRect([a, b]: Seg, r: Rect) {
  let [t0, t1] = [0, 1];
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  for (const [p, q] of [[-dx, a.x - r.l], [dx, r.r - a.x], [-dy, a.y - r.t], [dy, r.b - a.y]]) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
}
export const inset = (r: Rect, by: number): Rect => ({ l: r.l + by, t: r.t + by, r: r.r - by, b: r.b - by });
export const rectsMeet = (p: Rect, q: Rect) => p.l < q.r && q.l < p.r && p.t < q.b && q.t < p.b;
/** About as wide as the viewer's 12px text: measuring needs no canvas. */
export const textW = (text: string, size = 12) => text.length * size * 0.55;

/**
 * Where some arrows cross the others, and how often they run behind a box: what the layout weighs when it
 * moves those arrows. Each pair is counted once.
 */
export function knots(some: Edge[], all: Edge[], boxes: { kind: string; x: number; y: number; w: number; h: number }[]) {
  let [crossings, through] = [0, 0];
  const mine = new Set(some);
  for (const a of some) {
    const sa = segs(a.poly);
    for (const b of all) {
      if (a === b || (mine.has(b) && all.indexOf(b) < all.indexOf(a)) || sharePort(a, b)) continue;
      for (const s of sa) for (const t of segs(b.poly)) if (cross(s, t)) crossings++;
    }
    if (a.stay) continue;
    for (const box of boxes) {
      const own = box.kind === a.from || box.kind === a.to;
      if (sa.some((seg) => hitsRect(seg, inset({ l: box.x, t: box.y, r: box.x + box.w, b: box.y + box.h }, own ? 4 : 2)))) through++;
    }
  }
  return { crossings, through };
}

/** The drawing's own counts: arrows against arrows and boxes, and room for names. */
/** `notes`, if given, collects what was counted, by arrow, for looking into a drawing. */
export function tangles(lay: Layout, notes?: string[]): Tangles {
  const edges = lay.edges;
  const all = edges.map((edge) => segs(edge.poly));
  const boxes = lay.kinds.map((kind) => lay.boxes[kind]);
  const rectOf = (kind: string): Rect => ({ l: lay.boxes[kind].x, t: lay.boxes[kind].y, r: lay.boxes[kind].x + lay.boxes[kind].w, b: lay.boxes[kind].y + lay.boxes[kind].h });
  let [crossings, overlaps, tight, throughBoxes, unnamed] = [0, 0, 0, 0, 0];
  for (let i = 0; i < edges.length; i++)
    for (let j = i + 1; j < edges.length; j++) {
      if (sharePort(edges[i], edges[j])) continue;
      let [same, side] = [0, 0];
      for (const s of all[i])
        for (const t of all[j]) {
          if (cross(s, t)) {
            crossings++;
            notes?.push(`cross ${edges[i].id} x ${edges[j].id} at ${Math.round(s[0].x)},${Math.round(s[0].y)}`);
          }
          same += together(s, t, 0, 4);
          side += together(s, t, 4, 10);
        }
      if (same >= 8) overlaps++;
      if (side >= 40) tight++;
      if (same >= 8 || side >= 40) notes?.push(`${same >= 8 ? `overlap ${Math.round(same)}` : `tight ${Math.round(side)}`} ${edges[i].id} ~ ${edges[j].id}`);
    }
  edges.forEach((edge, i) => {
    for (const box of boxes) {
      const own = box.kind === edge.from || box.kind === edge.to;
      // An arrow's own box: only if it runs inside it, past its port. A loop sits on its corner.
      if (own && edge.stay) continue;
      if (all[i].some((seg) => hitsRect(seg, inset(rectOf(box.kind), own ? 4 : 2)))) throughBoxes++;
    }
  });
  // A name needs a clear spot on its own arrow: off every box and every other arrow.
  for (const [i, edge] of edges.entries()) {
    if (edge.stay || edge.from === "start") continue;
    const w = textW(human(edge.events[0] ?? ""), 11.5) + 10;
    const h = 17;
    let clear = false;
    for (let d = 10; d < edge.len - 10 && !clear; d += 6) {
      const at = alongPoly(edge.poly, d);
      const rect: Rect = { l: at.x - w / 2, t: at.y - h / 2, r: at.x + w / 2, b: at.y + h / 2 };
      if (boxes.some((box) => rectsMeet(rect, { ...rectOf(box.kind), l: box.x - 3, t: box.y - 3, r: box.x + box.w + 3, b: box.y + box.h + 3 }))) continue;
      if (all.some((list, j) => j !== i && !sharePort(edge, edges[j]) && list.some((seg) => hitsRect(seg, rect)))) continue;
      clear = true;
    }
    if (!clear) unnamed++;
  }
  return { crossings, throughBoxes, overlaps, tight, unnamed };
}

function alongPoly(poly: Pt[], distance: number): Pt {
  let left = distance;
  for (let i = 1; i < poly.length; i++) {
    const size = Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y);
    if (left <= size) return { x: poly[i - 1].x + ((poly[i].x - poly[i - 1].x) * left) / size, y: poly[i - 1].y + ((poly[i].y - poly[i - 1].y) * left) / size };
    left -= size;
  }
  return poly[poly.length - 1];
}

