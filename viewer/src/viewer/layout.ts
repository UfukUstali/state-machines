// Lays a machine out from its manifest alone, the same way every time: the
// happy path runs left to right along the middle, states that go wrong or
// end early drop below it, detours that come back sit above, and loops arc
// back over the top. No layout engine: columns and lanes are worked out from
// the rules, so two machines with the same shape draw the same.
//
// Vertical is the same plan turned: the happy path runs top to bottom, so time
// flows down, and lanes sit beside it (going wrong to the right, detours to the
// left). It's worked out in the same terms, along the path ("main") and across
// it ("cross"), with boxes sized for a column of states, then the points are
// swapped to x and y at the end. Text is drawn upright on the boxes, so nothing
// is rotated.
import type { Manifest } from "./types";
import { human, unhappy } from "./words";

export type Pt = { x: number; y: number };
export type Side = "left" | "right" | "top" | "bottom";
/** A state's box. `cy` is its name's row: a box with data under the name grows downward from there. */
export type Box = { kind: string; col: number; lane: number; x: number; y: number; w: number; h: number; cx: number; cy: number; final: boolean; spine: boolean };
export type Edge = {
  id: string; // "from>to": one arrow per pair of states, whatever events take it
  from: string; // a state, or "start"
  to: string;
  events: string[];
  /** The events that keep the row in its state: a small loop on the box. */
  stay: boolean;
  spine: boolean;
  /** The one arrow that ties a state off the happy path to the drawing: drawn faintly when nothing else is. */
  stem: boolean;
  /** The side of its source it leaves by. */
  side: Side;
  /** Its shape: along a lane, an arc over states, or a turn between lanes (into a side, or along the gap and in from above or below). */
  how: Raw["how"] | "loop";
  d: string;
  poly: Pt[];
  len: number;
  head: string;
};
export type Direction = "horizontal" | "vertical";
export type Layout = {
  dir: Direction;
  boxes: Record<string, Box>;
  kinds: string[];
  edges: Edge[];
  byId: Record<string, Edge>;
  start: Pt;
  spine: string[];
  /** The drawing's bounds, with room for doors and labels around it. */
  x: number;
  y: number;
  width: number;
  height: number;
};

export const H = 40;
const GAP = 140; // between columns: a door sits in it
const LANE = 118;
const START = 50; // the start dot, left of the first state
const CHANNEL = 22; // where arrows run between two lanes
// Vertical: the gap between one rank and the next (a door and a name fit on the arrow in it), and between
// two lanes side by side (room for the arrows that run down between them, and a door on one).
const RANK_GAP_V = 92;
const LANE_GAP_V = 104;

const unique = <T>(items: T[]) => [...new Set(items)];

/** The happy path, and each state's column and lane. `path` overrides the happy path, as the app's config may. */
export function plan(m: Manifest, path?: string[]) {
  const kinds = m.states.map((state) => state.kind);
  const final = new Set(m.states.filter((state) => state.final).map((state) => state.kind));
  const succ: Record<string, string[]> = Object.fromEntries(kinds.map((kind) => [kind, []]));
  const preds: Record<string, string[]> = Object.fromEntries(kinds.map((kind) => [kind, []]));
  for (const item of m.transitions) {
    if (item.from === "start" || item.to === null || item.to === item.from || !succ[item.from] || !preds[item.to]) continue;
    if (!succ[item.from].includes(item.to)) succ[item.from].push(item.to);
    if (!preds[item.to].includes(item.from)) preds[item.to].push(item.from);
  }
  const starts = unique(m.transitions.filter((item) => item.from === "start" && item.to).map((item) => item.to!));
  const first = starts[0] ?? kinds[0];
  const good = (kind: string) => kind === first || !unhappy(kind);

  // The longest path from the first state through states that aren't a way
  // of going wrong, to `target` if there is one. Declared order breaks ties.
  const longest = (target?: string) => {
    let best: string[] = [];
    let budget = 20_000;
    const walk = (trail: string[]) => {
      const at = trail[trail.length - 1];
      if ((target === undefined || at === target) && trail.length > best.length) best = trail;
      if (at === target || budget-- < 0) return;
      for (const next of succ[at]) if (good(next) && !trail.includes(next)) walk([...trail, next]);
    };
    walk([first]);
    return best;
  };
  // Where the happy path ends: the first final state declared that isn't a failure, if it can be reached.
  const target = kinds.find((kind) => final.has(kind) && good(kind) && kind !== first && longest(kind).length);
  const given = path?.filter((kind) => kinds.includes(kind));
  const spine = given?.length ? given : longest(target);

  const col: Record<string, number> = Object.fromEntries(spine.map((kind, index) => [kind, index]));
  const onSpine = new Set(spine);
  // Off the path: one column past the last state on the path that leads to it, so time still flows right...
  for (const kind of kinds) {
    const from = preds[kind].filter((pred) => onSpine.has(pred));
    if (!(kind in col) && from.length) col[kind] = Math.max(...from.map((pred) => col[pred])) + 1;
  }
  // ...and a state only reached from off the path sits one past the nearest of those.
  for (let pass = 0; pass < kinds.length; pass++)
    for (const kind of kinds) {
      const from = preds[kind].filter((pred) => pred in col);
      if (!(kind in col) && from.length) col[kind] = Math.min(...from.map((pred) => col[pred])) + 1;
    }
  for (const kind of kinds) col[kind] ??= 0;

  // Lanes: the path on 0. Below it, what's final or a way of going wrong, and what only follows from those. Above, detours.
  const lane: Record<string, number> = Object.fromEntries(spine.map((kind) => [kind, 0]));
  const taken = new Set(spine.map((kind) => `${col[kind]}:0`));
  const rest = kinds.filter((kind) => !onSpine.has(kind)).sort((a, b) => col[a] - col[b] || kinds.indexOf(a) - kinds.indexOf(b));
  for (const kind of rest) {
    const off = preds[kind].filter((pred) => !onSpine.has(pred) && pred in lane);
    const below = final.has(kind) || unhappy(kind) || (!preds[kind].some((pred) => onSpine.has(pred)) && off.some((pred) => lane[pred] > 0)) || !preds[kind].length;
    const step = below ? 1 : -1;
    let at = step;
    while (taken.has(`${col[kind]}:${at}`)) at += step;
    lane[kind] = at;
    taken.add(`${col[kind]}:${at}`);
  }
  return { kinds, final, spine, col, lane, starts: starts.length ? starts : [first] };
}

export const widthOf = (m: Manifest) => Math.min(190, Math.max(100, ...m.states.map((state) => human(state.kind).length * 7.4 + 42)));

const cache = new WeakMap<Manifest, Map<string, Layout>>();
/** More room for a state's box: the token's, which shows its data under its name. */
export type Extra = Record<string, { h?: number; w?: number }>;
/** The machine's drawing. `extra`: a bigger box for a state; a wider one widens its whole column. */
export function layout(m: Manifest, extra: Extra = {}, path?: string[], dir: Direction = "horizontal"): Layout {
  const key = JSON.stringify([extra, path, dir]);
  const hit = cache.get(m)?.get(key);
  if (hit) return hit;
  const made = compute(m, extra, path, dir);
  if (!cache.has(m)) cache.set(m, new Map());
  cache.get(m)!.set(key, made);
  return made;
}

type Raw = { id: string; from: string; to: string; events: string[]; s: Side; t: Side; how: "straight" | "arc" | "elbow" | "channel"; back: boolean };

// From here on, in the main/cross terms above: `x` is along the path and `y` across it. Horizontal, those
// are the page's x and y. Vertical, they're swapped at the end.
function compute(m: Manifest, extra: Extra, path: string[] | undefined, dir: Direction): Layout {
  const { kinds, final, spine, col, lane, starts } = plan(m, path);
  const vertical = dir === "vertical";
  const w = widthOf(m);
  const gap = vertical ? RANK_GAP_V : GAP;
  // Horizontal: every box in a column is as wide as the widest, and the columns after it move over to make
  // room. Vertical: a rank is as tall as its tallest box (the token's, with its data), and the ranks under it move down.
  const cols = Math.max(0, ...kinds.map((kind) => col[kind])) + 1;
  const colW = Array.from({ length: cols }, (_, c) =>
    vertical ? Math.max(H, ...kinds.filter((kind) => col[kind] === c).map((kind) => H + (extra[kind]?.h ?? 0))) : Math.max(w, ...kinds.filter((kind) => col[kind] === c).map((kind) => extra[kind]?.w ?? 0)),
  );
  const colX = colW.map((_, c) => colW.slice(0, c).reduce((sum, each) => sum + each + gap, 0));
  // A box made taller (the token's, with its data) pushes the lanes under it down by as much, so it
  // never grows into the state below it, or the arrows that turn between them.
  const lanes = kinds.map((kind) => lane[kind]);
  const grow = (l: number) => Math.max(0, ...kinds.filter((kind) => lane[kind] === l).map((kind) => extra[kind]?.h ?? 0));
  const laneY = (l: number) => {
    let y = l * LANE;
    for (let above = Math.min(0, ...lanes); above < l; above++) y += grow(above);
    return y;
  };
  // Vertical: a lane is a column of boxes, all as wide as its widest, centred on the path's lane at 0.
  const laneW = (l: number) => Math.max(w, ...kinds.filter((kind) => lane[kind] === l).map((kind) => extra[kind]?.w ?? 0));
  const laneStart = (l: number): number => (l === 0 ? -laneW(0) / 2 : l > 0 ? laneStart(l - 1) + laneW(l - 1) + LANE_GAP_V : laneStart(l + 1) - LANE_GAP_V - laneW(l));
  /** Where a lane's boxes begin, across the path: what an arrow running in the gap before it keeps clear of. */
  const crossStart = (l: number) => (vertical ? laneStart(l) : laneY(l) - H / 2);
  const boxes: Record<string, Box> = {};
  for (const kind of kinds) {
    const x = colX[col[kind]];
    if (vertical) {
      // Its own height (only the token's grows), its name at the top of its rank, so names in a rank line up.
      const [y, bh] = [laneStart(lane[kind]), laneW(lane[kind])];
      boxes[kind] = { kind, col: col[kind], lane: lane[kind], x, y, w: H + (extra[kind]?.h ?? 0), h: bh, cx: x + H / 2, cy: y + bh / 2, final: final.has(kind), spine: spine.includes(kind) };
      continue;
    }
    const cy = laneY(lane[kind]);
    const bw = colW[col[kind]];
    boxes[kind] = { kind, col: col[kind], lane: lane[kind], x, y: cy - H / 2, w: bw, h: H + (extra[kind]?.h ?? 0), cx: x + bw / 2, cy, final: final.has(kind), spine: spine.includes(kind) };
  }
  const at = (c: number, l: number) => kinds.some((kind) => col[kind] === c && lane[kind] === l);
  const start: Pt = { x: -START, y: vertical ? 0 : laneY(0) };

  // One arrow per pair of states, with every event that takes it.
  const pairs = new Map<string, Raw>();
  const stays = new Map<string, string[]>();
  for (const item of m.transitions) {
    if (item.from === "start" || !boxes[item.from]) continue;
    if (item.to === null || item.to === item.from) {
      if (!stays.get(item.from)?.includes(item.event)) stays.set(item.from, [...(stays.get(item.from) ?? []), item.event]);
      continue;
    }
    if (!boxes[item.to]) continue;
    const id = `${item.from}>${item.to}`;
    const pair = pairs.get(id) ?? { id, from: item.from, to: item.to, events: [], ...route(boxes[item.from], boxes[item.to]) };
    if (!pair.events.includes(item.event)) pair.events.push(item.event);
    pairs.set(id, pair);
  }

  // How an arrow gets from a to b: straight along a lane, an arc over the
  // states between, or a turn through the gap between two lanes.
  function route(a: Box, b: Box): Pick<Raw, "s" | "t" | "how" | "back"> {
    const [dc, dl] = [b.col - a.col, b.lane - a.lane];
    const between = (l: number) => {
      for (let c = Math.min(a.col, b.col) + 1; c < Math.max(a.col, b.col); c++) if (at(c, l)) return true;
      return false;
    };
    if (dl === 0) {
      if (dc > 0 && !between(a.lane)) return { s: "right", t: "left", how: "straight", back: false };
      const side = a.lane > 0 ? "bottom" : "top";
      return { s: side, t: side, how: "arc", back: dc < 0 };
    }
    const s = dl > 0 ? "bottom" : "top";
    if (dc === 0) return { s, t: dl > 0 ? "top" : "bottom", how: "straight", back: false };
    // Down (or up) the source's column and straight into the target's side, if nothing is in the way...
    let blocked = between(b.lane) || at(a.col, b.lane);
    for (let l = Math.min(a.lane, b.lane) + 1; l < Math.max(a.lane, b.lane); l++) blocked ||= at(a.col, l);
    if (!blocked) return { s, t: dc > 0 ? "left" : "right", how: "elbow", back: dc < 0 };
    // ...or else along the gap beside the target's lane, and in through its top or bottom.
    return { s, t: dl > 0 ? "top" : "bottom", how: "channel", back: dc < 0 };
  }

  // Arrows that turn through the gap above a lane run as buses: every arrow into one lower state from
  // above (Delete, from four states), or out of it upward (Lift, to seven), shares one trunk and one port
  // on that state, and meets the trunk like a junction. So two arrows never run along the same line
  // looking like one, and a hub's dozen arrows read as two. Buses in the same gap run a few px apart.
  const busOf = new Map<string, string>();
  const buses = new Map<string, { lower: Box; xs: number[] }>();
  for (const raw of pairs.values()) {
    if (raw.how !== "channel") continue;
    const down = boxes[raw.to].lane > boxes[raw.from].lane;
    const lower = boxes[down ? raw.to : raw.from];
    const key = `${lower.kind}|${down ? "in" : "out"}|${raw.back}`;
    busOf.set(raw.id, key);
    const bus = buses.get(key) ?? { lower, xs: [lower.cx] };
    bus.xs.push(boxes[down ? raw.from : raw.to].cx);
    buses.set(key, bus);
  }
  const trunk = new Map<string, number>();
  const gaps = new Map<number, string[]>();
  for (const [key, bus] of buses) gaps.set(bus.lower.lane, [...(gaps.get(bus.lower.lane) ?? []), key]);
  for (const [lane, keys] of gaps) {
    // The shortest bus runs nearest its lane, so short hops stay tight and long runs pass over them.
    const wide = (key: string) => Math.max(...buses.get(key)!.xs) - Math.min(...buses.get(key)!.xs);
    keys.sort((p, q) => wide(p) - wide(q));
    const step = Math.min(7, 36 / Math.max(1, keys.length - 1));
    keys.forEach((key, index) => trunk.set(key, crossStart(lane) - CHANNEL - index * step));
  }

  // Where each arrow meets a box: spread along the side, in the order of where they come from, so they don't cross.
  type End = { raw: Raw; other: Box; end: "s" | "t"; bus?: string };
  const ends: Record<string, End[]> = {};
  for (const raw of pairs.values()) {
    const bus = busOf.get(raw.id);
    const down = boxes[raw.to].lane > boxes[raw.from].lane;
    // Arrows that turn into the same side of a state from the same way (Suspend, from three states
    // above) end on one run along its lane: they join it, and share its port.
    const joins = raw.how === "elbow" ? `${raw.to}|${raw.t}|${Math.sign(boxes[raw.from].cy - boxes[raw.to].cy)}` : undefined;
    (ends[`${raw.from}|${raw.s}`] ??= []).push({ raw, other: boxes[raw.to], end: "s", bus: bus && !down ? bus : undefined });
    (ends[`${raw.to}|${raw.t}`] ??= []).push({ raw, other: boxes[raw.from], end: "t", bus: bus && down ? bus : joins });
  }
  const offset = new Map<string, number>();
  for (const [key, list] of Object.entries(ends)) {
    const [kind, side] = key.split("|") as [string, Side];
    const box = boxes[kind];
    if (side === "left" || side === "right") {
      // An arrow along the lane stays on its centre line. The others step away from it, toward where they come from.
      for (const sign of [-1, 1]) {
        const group = list.filter((item) => Math.sign(item.other.cy - box.cy) === sign).sort((p, q) => Math.abs(p.other.cy - box.cy) - Math.abs(q.other.cy - box.cy));
        const slots: End[][] = [];
        for (const item of group) {
          const slot = item.bus ? slots.find((other) => other[0].bus === item.bus) : undefined;
          if (slot) slot.push(item);
          else slots.push([item]);
        }
        const step = Math.min(9, (H * 0.36) / Math.max(1, slots.length));
        slots.forEach((slot, index) => slot.forEach((item) => offset.set(`${item.raw.id}|${item.end}`, sign * (index + 1) * step)));
      }
      continue;
    }
    // Along a top or bottom: left to right by where the other end is. Of two that go the same way, the deeper turns first.
    // A bus takes one place, where its nearest member would.
    const depth = (item: End) => Math.abs(item.other.lane - box.lane) * Math.sign(item.other.cx - box.cx || 1);
    const slots: End[][] = [];
    for (const item of list) {
      const slot = item.bus ? slots.find((other) => other[0].bus === item.bus) : undefined;
      if (slot) slot.push(item);
      else slots.push([item]);
    }
    const lead = (slot: End[]) => slot.reduce((best, item) => (Math.abs(item.other.cx - box.cx) < Math.abs(best.other.cx - box.cx) ? item : best));
    slots.sort((p, q) => lead(p).other.cx - lead(q).other.cx || depth(lead(q)) - depth(lead(p)));
    const step = Math.min(18, (box.w * 0.7) / slots.length);
    slots.forEach((slot, index) => slot.forEach((item) => offset.set(`${item.raw.id}|${item.end}`, (index - (slots.length - 1) / 2) * step)));
  }
  const port = (box: Box, side: Side, off: number): Pt =>
    side === "left" ? { x: box.x, y: box.cy + off } : side === "right" ? { x: box.x + box.w, y: box.cy + off } : side === "top" ? { x: box.cx + off, y: box.y } : { x: box.cx + off, y: box.y + box.h };

  const edges: Edge[] = [];
  const add = (id: string, from: string, to: string, events: string[], side: Side, shape: { d: string; poly: Pt[] }, how: Edge["how"] = "straight") => {
    const stay = how === "loop";
    const onSpine = !stay && (from === "start" ? to === spine[0] : spine.indexOf(to) === spine.indexOf(from) + 1 && spine.includes(from));
    edges.push({ id, from, to, events, stay, spine: onSpine, stem: false, side, how, ...shape, len: length(shape.poly), head: head(shape.poly) });
  };
  for (const raw of pairs.values()) {
    const [a, b] = [boxes[raw.from], boxes[raw.to]];
    const p0 = port(a, raw.s, offset.get(`${raw.id}|s`) ?? 0);
    const p1 = port(b, raw.t, offset.get(`${raw.id}|t`) ?? 0);
    if (raw.how === "arc") {
      const up = raw.s === "top" ? -1 : 1;
      const lift = up * Math.min(104, 38 + 15 * Math.abs(b.col - a.col));
      add(raw.id, raw.from, raw.to, raw.events, raw.s, cubic(p0, { x: p0.x, y: p0.y + lift }, { x: p1.x, y: p1.y + lift }, p1), "arc");
    } else if (raw.how === "elbow") add(raw.id, raw.from, raw.to, raw.events, raw.s, lines([p0, { x: p0.x, y: p1.y }, p1]), "elbow");
    else if (raw.how === "channel") {
      const down = b.lane > a.lane;
      const [upper, lower] = down ? [a, b] : [b, a];
      const [pu, pl] = down ? [p0, p1] : [p1, p0];
      const y = trunk.get(busOf.get(raw.id)!)!;
      // The long run down (or up) is in the upper state's column. With a state in the way there, it
      // steps into the gap beside that column instead of passing behind the state's box.
      let blocked = false;
      for (let l = Math.min(a.lane, b.lane) + 1; l < Math.max(a.lane, b.lane); l++) blocked ||= at(upper.col, l);
      let pts: Pt[];
      if (!blocked) pts = Math.abs(pu.x - pl.x) < 14 ? [pu, { x: pu.x, y: pl.y }] : [pu, { x: pu.x, y }, { x: pl.x, y }, pl];
      else {
        const toward = Math.sign(lower.col - upper.col) || 1;
        // An arrow back up runs a little inside one going down, so the two don't share a line.
        const inside = down ? 0 : 7;
        const gx = (toward > 0 ? colX[upper.col] + colW[upper.col] + gap / 2 : upper.x - gap / 2) - toward * inside;
        const below = Math.max(...Object.values(boxes).filter((box) => box.lane === upper.lane).map((box) => box.y + box.h)) + CHANNEL + inside;
        pts = [pu, { x: pu.x, y: below }, { x: gx, y: below }, { x: gx, y }, { x: pl.x, y }, pl];
      }
      add(raw.id, raw.from, raw.to, raw.events, raw.s, lines(down ? pts : pts.reverse()), "channel");
    } else if (raw.s === "right") add(raw.id, raw.from, raw.to, raw.events, raw.s, lines([{ x: p0.x, y: a.cy }, { x: p1.x, y: b.cy }]));
    else add(raw.id, raw.from, raw.to, raw.events, raw.s, lines([p0, { x: p0.x, y: p1.y }]));
  }
  // The events that keep a row where it is: one small loop at the box's left corner, on the side away
  // from the happy path (below it, the bottom), where the buses don't run.
  for (const [kind, events] of stays) {
    const box = boxes[kind];
    const under = box.lane > 0;
    const [x, y, up] = [box.x + 14, under ? box.y + box.h : box.y, under ? 1 : -1];
    add(`${kind}>${kind}`, kind, kind, events, under ? "bottom" : "top", cubic({ x, y }, { x: x - 13, y: y + up * 25 }, { x: x + 27, y: y + up * 25 }, { x: x + 14, y }), "loop");
  }
  // How a row is born: from the start dot to each state a start event picks.
  for (const kind of starts) {
    const box = boxes[kind];
    if (!box) continue;
    const events = unique(m.transitions.filter((item) => item.from === "start" && item.to === kind).map((item) => item.event));
    const to = { x: box.x, y: box.cy };
    add(`start>${kind}`, "start", kind, events, "right", box.lane === 0 && box.col === 0 ? lines([{ x: start.x + 5, y: start.y }, to]) : lines([{ x: start.x, y: start.y + 5 * Math.sign(box.cy - start.y) }, { x: start.x, y: box.cy }, to]));
  }

  // Each state off the happy path keeps one arrow in, drawn faintly when nothing else is, so no state floats
  // loose: from the last state on the path that leads to it (the shortest), else from the nearest state, else its birth.
  for (const kind of kinds) {
    if (spine.includes(kind)) continue;
    const into = edges.filter((edge) => edge.to === kind && !edge.stay);
    const pick = (list: Edge[]) => list.sort((p, q) => p.len - q.len)[0];
    const stem = pick(into.filter((edge) => edge.from !== "start" && spine.includes(edge.from))) ?? pick(into.filter((edge) => edge.from !== "start")) ?? into[0];
    if (stem) stem.stem = true;
  }

  if (vertical) {
    // Main and cross become y and x: each box, point and path is turned, and each side with it.
    const turn = (p: Pt): Pt => ({ x: p.y, y: p.x });
    const sides: Record<Side, Side> = { left: "top", right: "bottom", top: "left", bottom: "right" };
    for (const kind of kinds) {
      const b = boxes[kind];
      boxes[kind] = { ...b, x: b.y, y: b.x, w: b.h, h: b.w, cx: b.cy, cy: b.cx };
    }
    for (const edge of edges) {
      edge.poly = edge.poly.map(turn);
      // A path is pairs of numbers, "x,y", after M, L, Q and C: swapping each pair turns it.
      edge.d = edge.d.replace(/(-?\d*\.?\d+(?:e[-+]?\d+)?),(-?\d*\.?\d+(?:e[-+]?\d+)?)/g, "$2,$1");
      edge.head = head(edge.poly);
      edge.side = sides[edge.side];
    }
    Object.assign(start, turn(start));
  }
  // Room around it for doors and names: more across the path, where they sit beside the arrows.
  const [padX, padY] = vertical ? [46, 30] : [20, 46];
  const xs = [start.x, ...Object.values(boxes).flatMap((box) => [box.x, box.x + box.w]), ...edges.flatMap((edge) => edge.poly.map((p) => p.x))];
  const ys = [start.y, ...Object.values(boxes).flatMap((box) => [box.y, box.y + box.h]), ...edges.flatMap((edge) => edge.poly.map((p) => p.y))];
  const [x0, x1, y0, y1] = [Math.min(...xs) - padX, Math.max(...xs) + padX, Math.min(...ys) - padY, Math.max(...ys) + padY];
  return { dir, boxes, kinds, edges, byId: Object.fromEntries(edges.map((edge) => [edge.id, edge])), start, spine, x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

// ------------------------------------------------------------------ Paths

const length = (poly: Pt[]) => poly.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - poly[i].x, p.y - poly[i].y), 0);

/** The point `distance` along a path. */
export function along(poly: Pt[], distance: number): Pt {
  let left = Math.max(0, distance);
  for (let i = 1; i < poly.length; i++) {
    const size = Math.hypot(poly[i].x - poly[i - 1].x, poly[i].y - poly[i - 1].y);
    if (left <= size || i === poly.length - 1) {
      const f = size ? Math.min(1, left / size) : 0;
      return { x: poly[i - 1].x + (poly[i].x - poly[i - 1].x) * f, y: poly[i - 1].y + (poly[i].y - poly[i - 1].y) * f };
    }
    left -= size;
  }
  return poly[poly.length - 1];
}

// A chevron at the path's end, pointing the way it was going.
function head(poly: Pt[]) {
  const [a, b] = [poly[poly.length - 2], poly[poly.length - 1]];
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  const wing = (turn: number) => `${(b.x - 7 * Math.cos(angle + turn)).toFixed(1)},${(b.y - 7 * Math.sin(angle + turn)).toFixed(1)}`;
  return `M${wing(-0.46)} L${b.x.toFixed(1)},${b.y.toFixed(1)} L${wing(0.46)}`;
}

// Straight runs with rounded corners.
function lines(pts: Pt[], r = 12) {
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, b, c] = [pts[i - 1], pts[i], pts[i + 1]];
    const [l1, l2] = [Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(c.x - b.x, c.y - b.y)];
    const rr = Math.min(r, l1 / 2, l2 / 2);
    if (!rr) continue;
    const q1 = { x: b.x - ((b.x - a.x) / l1) * rr, y: b.y - ((b.y - a.y) / l1) * rr };
    const q2 = { x: b.x + ((c.x - b.x) / l2) * rr, y: b.y + ((c.y - b.y) / l2) * rr };
    d += ` L${q1.x.toFixed(1)},${q1.y.toFixed(1)} Q${b.x},${b.y} ${q2.x.toFixed(1)},${q2.y.toFixed(1)}`;
  }
  const last = pts[pts.length - 1];
  return { d: `${d} L${last.x},${last.y}`, poly: pts };
}

function cubic(p0: Pt, c1: Pt, c2: Pt, p1: Pt) {
  const poly: Pt[] = [];
  for (let i = 0; i <= 20; i++) {
    const [t, u] = [i / 20, 1 - i / 20];
    poly.push({ x: u * u * u * p0.x + 3 * u * u * t * c1.x + 3 * u * t * t * c2.x + t * t * t * p1.x, y: u * u * u * p0.y + 3 * u * u * t * c1.y + 3 * u * t * t * c2.y + t * t * t * p1.y });
  }
  return { d: `M${p0.x},${p0.y} C${c1.x},${c1.y} ${c2.x},${c2.y} ${p1.x},${p1.y}`, poly };
}

// ------------------------------------------------------------------ Doors

export const DOOR_H = 24;
/** A door to place: the arrow it's on, and how wide its pill is. */
export type DoorSpec = { key: string; edge: Edge; w: number };

/**
 * Where each door sits: on its own arrow, toward the state it leads to. On an
 * arrow along the lane, in the gap between the two states. On one that turns,
 * just past the turn, on the run toward its state. On an arc, at its top. A
 * door that would cover another moves further along its arrow.
 */
export function placeDoors(lay: Layout, kind: string, specs: DoorSpec[]): Record<string, Pt> {
  const box = lay.boxes[kind];
  const placed: Record<string, Pt> = {};
  if (!box) return placed;
  const rects: { x: number; y: number; w: number }[] = [];
  const hits = (at: Pt, w: number) => rects.some((other) => Math.abs(other.y - at.y) < DOOR_H + 4 && Math.abs(other.x - at.x) < (other.w + w) / 2 + 6);
  // Several events on one arrow line up along it, in the order the rules declare them.
  const seen = new Map<Edge, number>();
  let stayAt: Pt | undefined;
  for (const spec of specs) {
    const { edge, w } = spec;
    const nth = seen.get(edge) ?? 0;
    seen.set(edge, nth + 1);
    let at: Pt;
    if (edge.stay && lay.dir === "vertical") {
      // Vertical, its loop is on the box's side: the pills stack down beside it, their near ends in line.
      const out = edge.side === "left" ? -1 : 1;
      stayAt ??= { x: out < 0 ? box.x - 36 : box.x + box.w + 36, y: box.y + DOOR_H / 2 + 2 };
      at = { x: stayAt.x + (out * w) / 2, y: stayAt.y };
      for (let tries = 0; tries < 6 && hits(at, w); tries++) at = { x: at.x, y: at.y + DOOR_H + 6 };
      stayAt = { x: stayAt.x, y: at.y + DOOR_H + 6 };
    } else if (edge.stay) {
      // What keeps it where it is: a row of pills over (or under) its loop, left to right, wrapping when
      // the row gets long, so four of them don't climb a tower out of the drawing.
      const up = edge.side === "top" ? -1 : 1;
      const wrap = box.x + Math.max(box.w * 2.4, 340);
      stayAt ??= { x: box.x + 2, y: up < 0 ? box.y - 40 : box.y + box.h + 40 };
      if (stayAt.x + w > wrap && stayAt.x > box.x + 2) stayAt = { x: box.x + 2, y: stayAt.y + up * (DOOR_H + 6) };
      at = { x: stayAt.x + w / 2, y: stayAt.y };
      for (let tries = 0; tries < 6 && hits(at, w); tries++) at = { x: at.x, y: at.y + up * (DOOR_H + 6) };
      stayAt = { x: at.x + w / 2 + 6, y: at.y };
    } else {
      const poly = edge.poly;
      const first = Math.hypot(poly[1].x - poly[0].x, poly[1].y - poly[0].y);
      const turns = edge.how === "elbow" || edge.how === "channel";
      const run = turns ? Math.hypot(poly[2].x - poly[1].x, poly[2].y - poly[1].y) : 0;
      let distance = turns ? first + Math.min(run / 2, 16 + w / 2) : edge.len / 2;
      at = along(poly, distance);
      // On a straight arrow there's nowhere along it to go, so the next door sits beside the first.
      const beside = edge.how === "straight" || edge.how === "arc";
      for (let tries = 0; tries < 8 && hits(at, w); tries++) {
        // Under an arc's top, toward the lane it bridges. Beside a straight arrow, one above and one below in turn.
        // Vertical, an arrow runs down: the next door sits below on an arc, and to either side of a straight one.
        if (lay.dir === "vertical" && edge.how === "arc") at = { x: at.x, y: at.y + DOOR_H + 5 };
        else if (lay.dir === "vertical" && beside) at = { x: at.x + (nth % 2 ? -1 : 1) * (w + 8) * Math.ceil((tries + 1) / 2), y: at.y };
        else if (edge.how === "arc") at = { x: at.x, y: at.y + (edge.side === "top" ? 1 : -1) * (DOOR_H + 5) };
        else if (beside) at = { x: at.x, y: at.y + (nth % 2 ? -1 : 1) * (DOOR_H + 5) * Math.ceil((tries + 1) / 2) };
        else at = along(poly, (distance += w * 0.5 + 12));
      }
    }
    rects.push({ ...at, w });
    placed[spec.key] = at;
  }
  return placed;
}
