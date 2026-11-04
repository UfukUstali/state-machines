// Lays a machine out as a metro line: the happy path straight along the
// middle, detours (states that lead back) above it, other endings below it.
// Generic: it only reads the manifest, plus how often each step was taken,
// to break ties between equally long paths.

import type { Manifest, World } from "../../model/types";

export type Station = { kind: string; col: number; lane: number; final: boolean; spine: boolean };
export type LineEdge = { from: string; to: string; back: boolean; events: string[] };
export type LineLayout = {
  stations: Record<string, Station>;
  edges: LineEdge[];
  /** States a row is born into (targets of `start` transitions). */
  starts: string[];
  /** Events that keep the row where it is, per state. */
  loops: Record<string, string[]>;
  cols: number;
  laneMin: number;
  laneMax: number;
};

const cache = new Map<Manifest, LineLayout>();

export function layoutLine(m: Manifest, world?: World): LineLayout {
  const hit = cache.get(m);
  if (hit) return hit;
  const out = compute(m, world ? traffic(m, world) : new Map());
  cache.set(m, out);
  return out;
}

function traffic(m: Manifest, world: World) {
  const t = new Map<string, number>();
  for (const r of Object.values(world.rows))
    for (const h of r.history) if (h.machine === m.name && !h.refused && h.from !== "start") t.set(`${h.from}>${h.to}`, (t.get(`${h.from}>${h.to}`) ?? 0) + 1);
  return t;
}

function compute(m: Manifest, traffic: Map<string, number>): LineLayout {
  const kinds = m.states.map((s) => s.kind);
  const finalOf = new Map(m.states.map((s) => [s.kind, s.final]));
  const succ = new Map<string, string[]>(kinds.map((k) => [k, []]));
  const loops: Record<string, string[]> = {};
  const edgeEvents = new Map<string, string[]>();
  let starts: string[] = [];
  for (const t of m.transitions) {
    if (t.from === "start") {
      if (t.to && !starts.includes(t.to)) starts.push(t.to);
      continue;
    }
    if (t.to === null || t.to === t.from) {
      (loops[t.from] ??= []).includes(t.event) || loops[t.from].push(t.event);
      continue;
    }
    const key = `${t.from}>${t.to}`;
    if (!edgeEvents.has(key)) {
      edgeEvents.set(key, []);
      succ.get(t.from)?.push(t.to);
    }
    const ev = edgeEvents.get(key)!;
    if (!ev.includes(t.event)) ev.push(t.event);
  }
  if (!starts.length) starts = [kinds[0]];

  // Back edges: the ones a depth-first walk from the start finds pointing at
  // a state still on its stack. Dropping them leaves a graph that only goes
  // forward, which is what gets laid out left to right.
  const mark = new Map<string, number>();
  const back = new Set<string>();
  const finish: string[] = [];
  const dfs = (n: string) => {
    mark.set(n, 1);
    for (const s of succ.get(n) ?? []) {
      if (mark.get(s) === 1) back.add(`${n}>${s}`);
      else if (!mark.get(s)) dfs(s);
    }
    mark.set(n, 2);
    finish.push(n);
  };
  for (const s of [...starts, ...kinds]) if (!mark.get(s)) dfs(s);
  const fwd = (n: string) => (succ.get(n) ?? []).filter((s) => !back.has(`${n}>${s}`));

  // Column: the longest forward path from a start.
  const col = new Map<string, number>();
  for (const n of [...finish].reverse()) {
    if (!col.has(n)) col.set(n, 0);
    for (const s of fwd(n)) col.set(s, Math.max(col.get(s) ?? 0, col.get(n)! + 1));
  }

  // The spine: the longest path from the first start to the first final
  // state the rules declare (usually the good ending), most-travelled on ties.
  const s0 = starts[0];
  const reach = new Set<string>();
  const walk = (n: string) => {
    if (reach.has(n)) return;
    reach.add(n);
    fwd(n).forEach(walk);
  };
  walk(s0);
  const target = kinds.find((k) => finalOf.get(k) && reach.has(k));
  const memo = new Map<string, { path: string[]; score: number } | null>();
  const best = (n: string): { path: string[]; score: number } | null => {
    if (memo.has(n)) return memo.get(n)!;
    let b: { path: string[]; score: number } | null = null;
    if (n === target) b = { path: [n], score: 1e6 };
    else {
      for (const s of fwd(n)) {
        const r = best(s);
        if (!r) continue;
        const score = r.score + 1e6 + (traffic.get(`${n}>${s}`) ?? 0);
        if (!b || score > b.score) b = { path: [n, ...r.path], score };
      }
      if (!b && !target) b = { path: [n], score: 1e6 };
    }
    memo.set(n, b);
    return b;
  };
  const spine = best(s0)?.path ?? [s0];

  // Lanes: spine on 0, detours above (-1, -2..), other endings below.
  const taken = new Set<string>();
  const lane = new Map<string, number>();
  for (const k of spine) {
    lane.set(k, 0);
    taken.add(`${col.get(k)}:0`);
  }
  const rest = kinds.filter((k) => !lane.has(k)).sort((a, b) => col.get(a)! - col.get(b)! || kinds.indexOf(a) - kinds.indexOf(b));
  for (const k of rest) {
    const side = finalOf.get(k) ? 1 : -1;
    let l = side;
    while (taken.has(`${col.get(k)}:${l}`)) l += side;
    lane.set(k, l);
    taken.add(`${col.get(k)}:${l}`);
  }

  const stations: Record<string, Station> = {};
  for (const k of kinds) stations[k] = { kind: k, col: col.get(k)!, lane: lane.get(k)!, final: !!finalOf.get(k), spine: spine.includes(k) };
  const edges: LineEdge[] = [...edgeEvents.entries()].map(([key, events]) => {
    const [from, to] = key.split(">");
    return { from, to, back: back.has(key) || col.get(to)! <= col.get(from)!, events };
  });
  const lanes = Object.values(stations).map((s) => s.lane);
  return {
    stations,
    edges,
    starts,
    loops,
    cols: Math.max(...Object.values(stations).map((s) => s.col)) + 1,
    laneMin: Math.min(0, ...lanes),
    laneMax: Math.max(0, ...lanes),
  };
}

// ---------- geometry ----------

export type P = { x: number; y: number };
export type Geo = { x0: number; y0: number; colW: number; laneH: number };

export const at = (g: Geo, s: Station): P => ({ x: g.x0 + s.col * g.colW, y: g.y0 + s.lane * g.laneH });

/** Points of a forward edge, metro style: horizontal runs joined by 45° diagonals. */
export function edgePoints(g: Geo, a: Station, b: Station): P[] {
  const p1 = at(g, a);
  const p2 = at(g, b);
  if (p1.y === p2.y) return [p1, p2];
  const dy = Math.abs(p2.y - p1.y);
  const dx = p2.x - p1.x;
  if (a.lane === 0 && b.lane !== 0) {
    // Branching off the spine: run on a little (clear of the label), then
    // turn. Deeper branches turn later, so a fan reads as parallel tracks.
    const run = Math.min(g.colW * 0.22 + (Math.abs(b.lane) - 1) * 14, dx * 0.45);
    const d = Math.min(dy, dx - run - 14);
    return [p1, { x: p1.x + run, y: p1.y }, { x: p1.x + run + d, y: p2.y }, p2];
  }
  if (b.lane === 0 || dx <= dy) {
    const d = Math.min(dy, dx * 0.7);
    return [p1, { x: p2.x - d, y: p1.y }, p2];
  }
  const mid = (p1.x + p2.x) / 2;
  const d = Math.min(dy, dx * 0.6);
  return [p1, { x: mid - d / 2, y: p1.y }, { x: mid + d / 2, y: p2.y }, p2];
}

/** A polyline with rounded corners, as an SVG path. */
export function rounded(pts: P[], r = 10): string {
  if (pts.length < 3) return `M${pts[0].x},${pts[0].y}` + pts.slice(1).map((p) => ` L${p.x},${p.y}`).join("");
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const l1 = Math.hypot(b.x - a.x, b.y - a.y);
    const l2 = Math.hypot(c.x - b.x, c.y - b.y);
    const rr = Math.min(r, l1 / 2, l2 / 2);
    const q1 = { x: b.x - ((b.x - a.x) / l1) * rr, y: b.y - ((b.y - a.y) / l1) * rr };
    const q2 = { x: b.x + ((c.x - b.x) / l2) * rr, y: b.y + ((c.y - b.y) / l2) * rr };
    d += ` L${q1.x.toFixed(1)},${q1.y.toFixed(1)} Q${b.x},${b.y} ${q2.x.toFixed(1)},${q2.y.toFixed(1)}`;
  }
  const z = pts[pts.length - 1];
  return d + ` L${z.x},${z.y}`;
}

export function along(pts: P[], t: number): P {
  const lens = pts.slice(1).map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y));
  let left = lens.reduce((a, b) => a + b, 0) * t;
  for (let i = 0; i < lens.length; i++) {
    if (left <= lens[i] || i === lens.length - 1) {
      const f = lens[i] ? Math.min(1, left / lens[i]) : 0;
      return { x: pts[i].x + (pts[i + 1].x - pts[i].x) * f, y: pts[i].y + (pts[i + 1].y - pts[i].y) * f };
    }
    left -= lens[i];
  }
  return pts[pts.length - 1];
}

/** A back edge: an arc that leaves upward (or downward) and comes back in. */
export function backArc(g: Geo, a: Station, b: Station, r: number) {
  const p1 = at(g, a);
  const p2 = at(g, b);
  const up = a.lane + b.lane <= 0;
  const s = up ? -1 : 1;
  const h = 26 + Math.abs(p1.x - p2.x) * 0.1 + Math.abs(p1.y - p2.y) * 0.5;
  const peak = (up ? Math.min(p1.y, p2.y) : Math.max(p1.y, p2.y)) + s * h;
  const q1 = { x: p1.x - 4, y: p1.y + s * r };
  const q2 = { x: p2.x + 4, y: p2.y + s * (r + 3) };
  const c1 = { x: q1.x - 6, y: peak };
  const c2 = { x: q2.x + 6, y: peak };
  const d = `M${q1.x},${q1.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${q2.x},${q2.y}`;
  const bez = (t: number): P => {
    const u = 1 - t;
    return {
      x: u * u * u * q1.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * q2.x,
      y: u * u * u * q1.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * q2.y,
    };
  };
  // A small chevron at the end, pointing into the station.
  const tip = q2;
  const arrow = `M${tip.x - 4},${tip.y + s * 5} L${tip.x},${tip.y} L${tip.x + 4},${tip.y + s * 5}`;
  return { d, arrow, point: bez, extent: peak };
}

/** "timedOut" -> "timed out", "pending_customer" -> "pending customer". */
export const words = (k: string) => k.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
