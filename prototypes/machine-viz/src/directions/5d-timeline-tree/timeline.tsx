// The timeline as one Dragology draggable. Time runs left to right: each
// column is a step the row took, each lane is one machine (the row's own,
// then its children's). The trail is solid; the only future drawn is one
// step ahead, as stubs fanning out of each lane's token at the tip.
import { inOrder, param, translate, type Draggable, type DragSpecBuilder } from "dragology";
import type { ReactElement } from "react";
import type { Manifest } from "../../model/types";
import { manifest, stateOf } from "../../model/world";
import {
  advanceLogged, causesOf, childrenOfNode, laneSlots, SPACING, depthBetween, formatClock, formatSpan, laneKey, leafOf, msAt, settle, targetsFor, timeScale, trailOf,
  type Lane, type Line, type Slot, type Step, type Target, type TNode, type Tone, type TT,
} from "./tree";

export const C = {
  paper: "#f6f5f2",
  frame: "#e6e2dc",
  line: "#d9d4cd",
  idle: "#cfc9c1",
  trail: "#57514a",
  text: "#36322e",
  muted: "#8b857d",
  faint: "#b3aea7",
  ink: "#26231f",
  ok: "#2f8a62",
  no: "#c4472f",
  time: "#6b5bd6",
  timeSoft: "#e6e2f6",
};
export const MONO = 'ui-monospace, "SF Mono", Menlo, monospace';

export const GUT = 168;
export const X0 = GUT + 76;
export const COL = 150;
const NARROW = 28;
const LABELS = 230;

const BIRTH = 64;
/** Where a refused stub stops: short of the column, at its wall. */
export const WALL = COL - 22;
/** Where a stub's label starts, from the token. */
export const LABELS_X = COL + 10;

// ---------- geometry ----------

export type LaneGeo = Lane & {
  y: number;
  h: number;
  m: Manifest;
  /** Per trail column: the lane's state after that step, and the move it made then (if any). */
  kinds: (string | undefined)[];
  moves: (Line | undefined)[];
  start: number;
  last: number;
  final: boolean;
  /** The row it's drawn on, shared with siblings that came and went before it, and its place there. */
  slot: string;
  tenant: number;
};
export type SlotGeo = Slot & { y: number; sep: boolean };
export type ColGeo = { x: number; w: number; node: TNode; dt: number; narrow: boolean };
export type Geo = { cols: ColGeo[]; lanes: LaneGeo[]; rows: SlotGeo[]; head: number; headX: number; W: number; H: number; rulerX1: number; ry: number };

export { SPACING };

/** `H` is the canvas height: the drawing sits in its middle, planned for the settled lanes, not a drag's preview. */
export function geometry(tt: TT, W: number, H: number): Geo {
  const trail = trailOf(tt);
  const headWorld = trail[trail.length - 1].world;
  // Columns are planned for `fit` steps, not the live trail, so a drag's preview doesn't reflow them.
  const segs = Math.max(1, tt.fit) - 1;
  const avail = W - X0 - COL - LABELS - 16;
  const narrowCount = segs * COL > avail ? Math.min(segs, Math.ceil((segs * COL - avail) / (COL - NARROW))) : 0;
  let x = X0;
  const cols: ColGeo[] = trail.map((node, i) => {
    const narrow = i >= 1 && i <= narrowCount;
    const w = i === 0 ? 0 : narrow ? NARROW : COL;
    x += w;
    return { x, w, node, narrow, dt: i ? node.world.now - trail[i - 1].world.now : 0 };
  });
  const ry = Math.round(Math.max(30, (H - tt.fitH - 52) / 2 - 16));
  let y = ry + 30;
  const rows: SlotGeo[] = laneSlots(tt).map((sl, i, all) => {
    const h = tt.drag ? (tt.slotH[sl.key] ?? sl.h) : sl.h;
    const g = { ...sl, h, y: y + h / 2, sep: i > 0 && all[i - 1].lanes[0].rowId !== sl.lanes[0].rowId };
    y += h;
    return g;
  });
  const slotOf = new Map(rows.flatMap((r) => r.lanes.map((l) => [l.key, r] as const)));
  const lanes = rows.flatMap((r) => r.lanes).map((l) => {
    const m = manifest(headWorld, l.machine);
    const kinds = trail.map((n) => n.world.rows[l.rowId]?.states[l.machine]?.kind);
    const moves = trail.map((n) => {
      const ls = n.step.lines.filter((x) => x.rowId === l.rowId && x.machine === l.machine);
      return ls[ls.length - 1];
    });
    const start = Math.max(0, kinds.findIndex((k) => k !== undefined));
    let last = start;
    moves.forEach((mv, i) => mv && (last = i));
    const final = !!stateOf(m, kinds[kinds.length - 1] ?? "")?.final;
    const sl = slotOf.get(l.key)!;
    const g: LaneGeo = { ...l, y: sl.y, h: sl.h, m, kinds, moves, start, last, final, slot: sl.key, tenant: sl.lanes.indexOf(l) };
    return g;
  });
  return { cols, lanes, rows, head: trail.length - 1, headX: cols[cols.length - 1].x, W, H: y + 24, rulerX1: W - 40, ry };
}

/** Stub offsets from the lane line, best first: straight on, then above, below, further out. */
export function slots(n: number): number[] {
  return Array.from({ length: n }, (_, j) => {
    const r = Math.ceil(j / 2);
    return (j % 2 ? -r : r) * SPACING;
  });
}

export const tokenWidth = (kind: string) => Math.ceil(kind.length * 6.9 + 28);
const textW = (s: string, size = 12) => s.length * size * 0.56;
const shorten = (s: string, max: number) => (s.length > max ? s.slice(0, max - 1) + "…" : s);

/** Where a stub ends, relative to the lane's token: the next column for a move, the wall for a refusal. */
export const stubEnd = (t: Target) => (t.ok ? COL : WALL);

/** A small fork, drawn rather than typed: the ⑂ glyph falls back to a font that renders it badly. */
function fork(x: number, y: number, color: string) {
  return (
    <g transform={translate(x, y)}>
      <path d="M0,-4.5L0,4.5M0,-1.5C0,1.5 5,0.5 5,3.5" fill="none" stroke={color} strokeWidth={1.2} strokeLinecap="round" />
      <circle transform={translate(0, -4.5)} r={1.3} fill={color} />
      <circle transform={translate(5, 3.8)} r={1.3} fill={color} />
    </g>
  );
}

export const toneColor: Record<Tone, string> = { ok: C.ink, timer: C.time, guard: C.no, order: C.faint, sender: C.faint };

// ---------- the draggable ----------

export type Hover =
  | { kind: "node"; lane: string; nodeId: string; el: Element }
  | { kind: "stub"; lane: string; key: string; el: Element }
  | { kind: "token"; lane: string; el: Element }
  | { kind: "branch"; lane: string; nodeId: string; leafId: string; el: Element };
export type Api = { hover: (h: Hover | null) => void; goTo: (nodeId: string) => void };

export const TIME = "__time";

const clean = (tt: TT): TT => ({ ...tt, drag: undefined, hint: undefined, pose: undefined, notice: undefined, last: undefined });

function tokenSpec(d: DragSpecBuilder<TT>, tt: TT, geo: Geo, lane: LaneGeo) {
  const head = tt.nodes[tt.head];
  const targets = targetsFor(tt, head.world, lane.key);
  const offs = slots(targets.length);
  const base = clean(tt);
  const kids = childrenOfNode(tt, tt.head);
  const cands: TT[] = targets.map((t, j) => {
    const at = { lane: lane.key, x: geo.headX + stubEnd(t), y: lane.y + offs[j] };
    const drag = { lane: lane.key, aim: t.key };
    const hint = drag;
    if (t.ok && t.result) {
      // Been here before? Then this is a redo: walk back into that branch rather than make a twin.
      const twin = kids.find((c) => c.step.actor === lane.key && c.step.key === t.key);
      if (twin) return { ...base, head: twin.id, drag, hint, pose: at, last: "step" };
      const id = `n${tt.seq + 1}`;
      const node: TNode = { id, parent: tt.head, world: t.result.world, step: t.result.step, seq: tt.seq + 1 };
      return { ...base, nodes: { ...tt.nodes, [id]: node }, head: id, seq: tt.seq + 1, drag, hint, pose: at, last: "step" };
    }
    return { ...base, drag, hint, pose: at, notice: { lane: lane.key, text: t.reason ?? "Refused", tone: t.tone }, last: "refused" };
  });
  const home: TT = { ...base, drag: { lane: lane.key }, hint: { lane: lane.key }, last: "none" };
  return d
    .closest(cands)
    .whenFar(home, { gap: 34 })
    .withFloating()
    .changeResult((r) => ({
      dropTransition: r.dropState.last === "step" ? { easing: "cubic-out", duration: 300 } : { easing: "elastic-out", duration: 820 },
    }))
    .onDrop((s) => (s.last === "step" ? { ...settle(s), hint: s.hint } : { ...s, pose: undefined, drag: undefined }));
}

/** Pulling the knob along the ruler lets time pass; each timer that comes due is its own step. */
function timeSpec(d: DragSpecBuilder<TT>, tt: TT) {
  const base = clean(tt);
  const head = tt.nodes[tt.head];
  const scale = timeScale(head.world);
  return d
    .vary({ ...base, scrub: 0.02 }, param("scrub"), { constraint: (s: TT) => inOrder([0, s.scrub, 1]) })
    .onDrop((s) => {
      const ms = msAt(scale, s.scrub);
      let cur = { ...base, scrub: 0 };
      let world = head.world;
      const until = world.now + ms;
      for (let i = 0; i < 12; i++) {
        const next = Object.values(world.rows)
          .flatMap((r) => Object.values(r.timers).flat())
          .map((t) => t.dueAt)
          .filter((at) => at <= until)
          .sort((a, b) => a - b)[0];
        if (next === undefined) break;
        const adv = advanceLogged(world, Math.max(1, next - world.now), tt.off);
        world = adv.world;
        if (!adv.lines.length) continue;
        const first = adv.lines[0];
        const step: Step = { kind: "time", lines: adv.lines, ms: adv.world.now - tt.nodes[cur.head].world.now, actor: laneKey(first.rowId, first.machine), key: first.to };
        const id = `n${cur.seq + 1}`;
        cur = { ...cur, nodes: { ...cur.nodes, [id]: { id, parent: cur.head, world, step, seq: cur.seq + 1 } }, head: id, seq: cur.seq + 1 };
      }
      // `hint` tells the page time is being pulled (the drop state's scrub is already back to 0).
      return cur.head === tt.head ? { ...base, scrub: 0, hint: { lane: TIME } } : { ...settle(cur), hint: { lane: TIME } };
    })
    .withDropTransition({ easing: "cubic-out", duration: 380 });
}

export function makeScene(W: number, H: number, api: { current: Api }): Draggable<TT> {
  return ({ state: tt, d, draggedId, isTracking }) => {
    const geo = geometry(tt, W, H);
    const RULER_Y = geo.ry;
    const head = tt.nodes[tt.head];
    const scale = timeScale(head.world);
    const { headX, rulerX1 } = geo;
    const knobX = headX + tt.scrub * (rulerX1 - headX);
    const scrubMs = tt.scrub > 0 ? msAt(scale, tt.scrub) : 0;
    const hasTimers = scale.marks.length > 0;

    const knob = (
      <g id="knob" transform={translate(knobX, RULER_Y)} dragologyZIndex={draggedId === "knob" ? "/1" : 6} dragologyOnDrag={hasTimers ? () => timeSpec(d, tt) : undefined} style={{ cursor: hasTimers ? "ew-resize" : "default" }} opacity={hasTimers ? 1 : 0}>
        <circle r={13} fill={C.time} opacity={0.12} />
        <circle r={6.5} fill={C.time} />
        <circle r={2.2} fill="#fff" />
      </g>
    );
    if (isTracking && draggedId === "knob") return <g>{knob}</g>;

    const els: ReactElement[] = [];
    const dragging = tt.drag?.lane;

    // ---------- the ruler: when each step happened, and what's due ----------
    const ticks = geo.cols.map((c) => `M${c.x},${RULER_Y - 3}L${c.x},${RULER_Y + 3}`).join("");
    els.push(
      <g id="ruler">
        <text transform={translate(24, RULER_Y + 4.5)} fontSize={13} fontFamily={MONO} fontWeight={500} fill={tt.scrub > 0 ? C.time : C.text}>
          <tspan fill={C.time}>◷ </tspan>
          {"+" + formatClock(head.world.now - tt.t0 + scrubMs)}
        </text>
        <line transform={translate(X0 - BIRTH, RULER_Y)} x2={rulerX1 - X0 + BIRTH} stroke={C.frame} strokeWidth={1.2} />
        <path d={ticks} stroke={C.faint} strokeWidth={1.2} />
        <line transform={translate(headX, RULER_Y)} x2={Math.max(0.01, knobX - headX)} stroke={C.time} strokeWidth={2.4} strokeLinecap="round" opacity={tt.scrub > 0 ? 1 : 0} />
      </g>,
    );
    for (const c of geo.cols)
      if (c.dt > 0)
        els.push(
          <g id={`dt-${c.node.id}`} transform={translate(c.x - c.w / 2, RULER_Y - 7)}>
            <text textAnchor="middle" fontSize={10} fontFamily={MONO} fill={C.time} opacity={c.narrow ? 0 : 0.85}>
              {"+" + formatSpan(c.dt)}
            </text>
          </g>,
        );
    for (const mk of scale.marks) {
      const passed = scrubMs >= mk.ms;
      els.push(
        <g id={`mk-${tt.head}-${Math.round(mk.ms)}`} transform={translate(headX + mk.p * (rulerX1 - headX), RULER_Y)}>
          <circle r={3.2} fill={passed ? C.time : "#fff"} stroke={C.time} strokeWidth={1.2} opacity={0.8} />
          <text transform={translate(0, -8)} textAnchor="middle" fontSize={10} fontFamily={MONO} fill={C.time} opacity={tt.scrub > 0 ? 1 : 0.55}>
            {formatSpan(mk.ms)}
          </text>
        </g>,
      );
    }

    // ---------- lanes ----------
    const laneByKey = new Map(geo.lanes.map((l) => [l.key, l]));
    const nameMax = Math.floor((GUT - 30) / 7.2);
    for (const R of geo.rows) {
      // A shared row is named for whoever's on it now.
      // A row shared by several siblings is named by its machine only; each sibling's name sits by its first step.
      const L = laneByKey.get(R.lanes[R.lanes.length - 1].key)!;
      const named = L.first && R.lanes.length === 1;
      els.push(
        <g id={`lb-${R.key}`} transform={translate(24, R.y)}>
          <line transform={translate(-4, -R.h / 2)} x2={W - 40} stroke={C.frame} opacity={R.sep ? 1 : 0} />
          <text transform={translate(0, named ? -3 : 4)} fontSize={13} fontWeight={650} fill={L.final ? C.muted : C.text} opacity={named ? 1 : 0}>
            {shorten(L.row.name, nameMax)}
          </text>
          <text transform={translate(0, named ? 13 : 4)} fontSize={10.5} fontFamily={MONO} fill={C.muted}>
            {L.machine}
          </text>
        </g>,
      );
    }
    for (const L of geo.lanes) {
      if (L.first && (geo.rows.find((r) => r.key === L.slot)?.lanes.length ?? 1) > 1)
        els.push(
          <g id={`nm-${L.key}`} transform={translate(geo.cols[L.start].x - 10 - (L.start === (L.final ? L.last : geo.head) ? tokenWidth(L.kinds[L.start] ?? "") / 2 : 0), L.y + 4)}>
            <text textAnchor="end" fontSize={10.5} fontWeight={600} fill={C.muted} opacity={geo.cols[L.start].narrow ? 0 : 1}>
              {L.row.name}
            </text>
          </g>,
        );

      // Segments: the lane's line into each step it took, with the event that moved it.
      let prevX: number | undefined = L.start === 0 ? X0 - BIRTH : undefined;
      geo.cols.forEach((c, i) => {
        const mv = L.moves[i];
        if (!mv || i < L.start) return;
        const linked = !!mv.via;
        const recent = i >= geo.head - 1;
        if (prevX !== undefined) {
          // Centred on the bit of segment the token doesn't cover.
          const tok = i === geo.head || (L.final && i === L.last) ? tokenWidth(L.kinds[i] ?? "") / 2 : 5;
          const midX = (c.x - (i === 0 ? BIRTH : c.w) + c.x - tok) / 2;
          // No room beside the token: the label waits (the hover card has it).
          const room = c.x - tok - (c.x - (i === 0 ? BIRTH : c.w)) >= textW(mv.event, 10) * 1.1 + 8;
          els.push(
            <g id={`sg-${c.node.id}-${L.key}`} transform={translate(0, L.y)}>
              <circle transform={translate(X0 - BIRTH, 0)} r={2.6} fill={C.faint} opacity={i === 0 ? 1 : 0} />
              <path d={`M${prevX},0L${c.x},0`} stroke={C.trail} strokeWidth={1.6} />
              <text transform={translate(midX, 16)} textAnchor="middle" fontSize={10} fontFamily={MONO} fontStyle={linked ? "italic" : "normal"} fill={recent ? C.muted : C.faint} opacity={c.narrow || !room ? 0 : 1}>
                {mv.event}
              </text>
            </g>,
          );
        }
        prevX = c.x;
      });
      // Waiting: nothing has happened on this lane since its last step.
      if (!L.final && L.last < geo.head)
        els.push(
          <g id={`tl-${L.key}`} transform={translate(0, L.y)}>
            <path d={`M${geo.cols[L.last].x},0L${headX},0`} stroke={C.idle} strokeWidth={1.6} strokeDasharray="1 4" strokeLinecap="round" />
          </g>,
        );

      // Nodes: the states the lane has been in. Click one to rewind there.
      geo.cols.forEach((c, i) => {
        if (i < L.start || (!L.moves[i] && i !== L.start)) return;
        // The token stands at a live lane's tip, and at a finished lane's last state.
        if (i === (L.final ? L.last : geo.head)) return;
        const kind = L.kinds[i] ?? "";
        const final = !!stateOf(L.m, kind)?.final;
        const recent = i >= geo.head - 1;
        const label = shorten(kind, Math.max(4, Math.floor((COL - 18) / 6.8)));
        const w = textW(label, 12) + 14;
        els.push(
          <g
            id={`nd-${c.node.id}-${L.key}`}
            transform={translate(c.x, L.y)}
            className="tt-node"
            onClick={() => api.current.goTo(c.node.id)}
            onMouseEnter={(e) => api.current.hover({ kind: "node", lane: L.key, nodeId: c.node.id, el: e.currentTarget })}
            onMouseLeave={() => api.current.hover(null)}
            style={{ cursor: "pointer" }}
          >
            <rect transform={translate(-Math.max(w, 16) / 2, -28)} width={Math.max(w, 16)} height={38} fill="#fff" opacity={0} />
            <circle r={final ? 6.5 : 0.01} fill="none" stroke={C.trail} strokeWidth={1.2} />
            <circle r={4.2} fill={C.trail} />
            <text transform={translate(0, -12)} textAnchor="middle" fontSize={12} fontWeight={550} fill={recent ? C.text : C.muted} opacity={c.narrow ? 0 : 1}>
              {label}
            </text>
          </g>,
        );
      });
    }

    // ---------- connectors: links between lanes, at the step they happened ----------
    geo.cols.forEach((c, i) => {
      c.node.step.lines.forEach((ln, j) => {
        if (!ln.via) return;
        const from = laneByKey.get(laneKey(ln.via.rowId, ln.via.machine));
        const to = laneByKey.get(laneKey(ln.rowId, ln.machine));
        if (!from || !to || from === to) return;
        const dir = Math.sign(to.y - from.y);
        // Clear of whatever stands at each end: a token (a pill) or a node (a dot with its name above).
        const isToken = (L: LaneGeo) => i === (L.final ? L.last : geo.head);
        const y1 = from.y + dir * (isToken(from) ? 12 : dir < 0 ? 25 : 7);
        const y2 = to.y - dir * (isToken(to) ? 13 : dir > 0 ? 26 : 7);
        els.push(
          <g id={`cn-${c.node.id}-${j}`} transform={translate(c.x, 0)}>
            <path d={`M0,${y1}L0,${y2}`} stroke={C.muted} strokeWidth={1.1} strokeDasharray="1.5 3" strokeLinecap="round" opacity={i === geo.head ? 0.9 : 0.6} />
            <path d={`M0,${y2 + dir * 6}L-3.5,${y2}L3.5,${y2}Z`} fill={C.muted} opacity={i === geo.head ? 0.9 : 0.6} />
          </g>,
        );
      });
    });

    // ---------- futures you left: a faint branch off the node where you forked ----------
    const trail = geo.cols.map((c) => c.node);
    trail.forEach((n, i) => {
      if (i >= geo.head) return;
      const alts = childrenOfNode(tt, n.id).filter((k) => k.id !== trail[i + 1].id);
      const perLane = new Map<string, number>();
      for (const alt of alts) {
        const L = laneByKey.get(alt.step.actor ?? "") ?? geo.lanes[0];
        const b = perLane.get(L.key) ?? 0;
        perLane.set(L.key, b + 1);
        const leaf = leafOf(tt, alt.id);
        const kind = leaf.world.rows[L.rowId]?.states[L.machine]?.kind ?? "?";
        const steps = depthBetween(tt, n.id, leaf.id);
        const label = shorten(kind, 14);
        const w = textW(label, 10.5) + 42;
        const dy = 30 + b * 21;
        els.push(
          <g
            id={`br-${alt.id}`}
            transform={translate(geo.cols[i].x, L.y)}
            className="tt-branch"
            onClick={() => api.current.goTo(leaf.id)}
            onMouseEnter={(e) => api.current.hover({ kind: "branch", lane: L.key, nodeId: n.id, leafId: leaf.id, el: e.currentTarget })}
            onMouseLeave={() => api.current.hover(null)}
            style={{ cursor: "pointer" }}
          >
            <path d={`M0,5 C0,${dy - 4} 6,${dy} 16,${dy}`} fill="none" stroke={C.faint} strokeWidth={1.2} strokeDasharray="2 3" />
            <g transform={translate(16, dy - 9)}>
              <rect width={w} height={18} rx={9} fill="#fff" stroke={C.line} />
              {fork(10, 9, C.muted)}
              <text transform={translate(21, 12.5)} fontSize={10.5} fill={C.muted}>
                {label}
              </text>
              <text transform={translate(w - 9, 12.5)} textAnchor="end" fontSize={9.5} fontFamily={MONO} fill={C.faint}>
                {steps}
              </text>
            </g>
          </g>,
        );
      }
    });

    // ---------- the tip: tokens, and the stubs fanning out of them ----------
    const kids = childrenOfNode(tt, tt.head);
    const causes = tt.drag?.aim ? causesOf(tt, head.world, tt.drag.lane, tt.drag.aim) : [];
    for (const L of geo.lanes) {
      if (L.final) continue;
      const kind = L.kinds[geo.head] ?? "";
      const tokW = tokenWidth(kind);
      const targets = targetsFor(tt, head.world, L.key);
      const offs = slots(targets.length);
      const stubs = targets.map((t, j) => {
        const off = offs[j];
        const sx = tokW / 2 + 2;
        const ex = stubEnd(t);
        const aimed = (tt.drag?.lane === L.key && tt.drag.aim === t.key) || causes.some((c) => c.lane === L.key && c.key === t.key);
        const d = `M${sx},0 C${sx + 46},0 ${ex - 58},${off} ${ex - 14},${off} L${ex},${off}`;
        const color = toneColor[t.tone];
        const twin = t.ok ? kids.find((c) => c.step.actor === L.key && c.step.key === t.key) : undefined;
        const progress = t.tone === "timer" && t.dueIn ? Math.min(1, scrubMs / t.dueIn) : 0;
        const name = t.loop ? "↺" : t.to;
        const evText = t.tone === "timer" && t.dueIn ? `◷ ${formatSpan(t.dueIn)}` : t.events.join(" · ");
        const nameW = textW(name, 12.5) + 8;
        return (
          <g
            className={`tt-stub`}
            data-stub={t.key}
            data-timer={t.tone === "timer" ? "1" : "0"}
            dragologyKey={t.key}
            onMouseEnter={(e) => api.current.hover({ kind: "stub", lane: L.key, key: t.key, el: e.currentTarget })}
            onMouseLeave={() => api.current.hover(null)}
          >
            <rect transform={translate(sx, off - SPACING / 2)} width={COL + LABELS - sx - 20} height={SPACING} fill="#fff" opacity={0} />
            <path d={d} fill="none" stroke={aimed ? C.ink : t.ok ? (t.tone === "timer" ? C.time : "#a9a39b") : C.line} strokeWidth={aimed ? 2 : 1.3} strokeDasharray={t.tone === "timer" ? "3 3" : t.ok ? "0" : "2 3"} />
            {/* While time is pulled, a timer's stub fills toward its firing. */}
            <path d={d} fill="none" stroke={C.time} strokeWidth={2.4} pathLength={1} strokeDasharray={`${progress} 1`} opacity={progress > 0 ? 1 : 0} />
            <g transform={translate(ex, off)}>
              {/* An open end for a move you can make; a wall for a refusal. */}
              <circle r={4.6} fill={progress >= 1 ? C.time : "#fff"} stroke={t.ok ? (aimed ? C.ink : t.tone === "timer" ? C.time : "#8d877f") : "#fff"} strokeWidth={1.4} opacity={t.ok ? 1 : 0} />
              <path d="M0,-6.5L0,6.5" stroke={color} strokeWidth={2.2} strokeLinecap="round" opacity={t.ok ? 0 : t.tone === "guard" ? 0.9 : 0.6} />
            </g>
            <g transform={translate(LABELS_X, off + 4)}>
              <text fontSize={12.5} fontWeight={t.ok ? 550 : 450} fill={t.ok ? C.text : C.faint}>
                {name}
              </text>
              <text transform={translate(nameW, 0)} fontSize={10} fontFamily={MONO} fill={t.tone === "timer" ? C.time : t.ok ? C.muted : C.faint} opacity={t.ok ? 1 : 0.8}>
                {evText}
              </text>
              {/* You've walked this way before: click to go back to where that branch ended. */}
              <g
                transform={translate(nameW + textW(evText, 9.5) * 1.08 + 8, -12)}
                opacity={twin ? 1 : 0}
                onClick={twin ? (e) => (e.stopPropagation(), api.current.goTo(leafOf(tt, twin.id).id)) : undefined}
                style={{ cursor: twin ? "pointer" : "default" }}
              >
                <rect width={22} height={16} rx={8} fill="#fff" stroke={C.line} />
                {fork(9, 8, C.muted)}
              </g>
            </g>
          </g>
        );
      });
      els.push(
        <g id={`fan-${tt.head}-${L.key}`} transform={translate(headX, L.y)} className="tt-fan" data-lane={L.key} opacity={dragging && dragging !== L.key && !causes.some((c) => c.lane === L.key) ? 0.25 : 1}>
          {stubs}
        </g>,
      );
    }

    // Tokens last, so they ride over stubs and connectors.
    // Every lane keeps its token, even a finished one (parked, muted, at its last state): a drag
    // that would finish a lane still needs the token in that preview to measure the drop.
    for (const L of geo.lanes) {
      const kind = L.kinds[geo.head] ?? "";
      // A finished lane parked in squeezed old history shrinks to a pip; hover still names it.
      const pip = L.final && geo.cols[L.last].narrow;
      const w = pip ? 12 : tokenWidth(kind);
      const pose = tt.pose?.lane === L.key ? tt.pose : undefined;
      const dragged = draggedId === `tok-${L.key}`;
      const movable = !L.final && !tt.scrub;
      els.push(
        <g
          id={`tok-${L.key}`}
          transform={translate(pose?.x ?? (L.final ? geo.cols[L.last].x : headX), pose?.y ?? L.y)}
          dragologyZIndex={dragged ? "/2" : 3}
          dragologyOnDrag={movable ? () => tokenSpec(d, tt, geo, L) : undefined}
          onMouseEnter={(e) => api.current.hover({ kind: "token", lane: L.key, el: e.currentTarget })}
          onMouseLeave={() => api.current.hover(null)}
          style={{ cursor: movable ? (dragged ? "grabbing" : "grab") : "default" }}
        >
          <rect transform={translate(-w / 2 + 1, -12 + (dragged ? 5 : 2))} width={w - 2} height={24} rx={12} fill="#000" opacity={L.final ? 0 : dragged ? 0.16 : 0.07} />
          <rect transform={translate(-w / 2, -12)} width={w} height={24} rx={12} fill={L.final ? "#8f8981" : C.ink} />
          <text transform={translate(0, 4.2)} textAnchor="middle" fontSize={12} fontWeight={550} fill="#fff" opacity={pip ? 0 : 1}>
            {kind}
          </text>
        </g>,
      );
    }

    // ---------- why a stub refuses: while aiming at it, and for a moment after the token springs back ----------
    const bubble = (id: string, x0: number, y: number, text: string, tone: Tone, keepLeft = false) => {
      const lines = wrap((tone === "timer" ? "◷ " : tone === "guard" ? "⊘ " : "") + text, 42);
      const w = Math.ceil(Math.max(...lines.map((l) => l.length)) * 6.3 + 26);
      const h = lines.length * 15 + 11;
      // A lingering notice stays clear of the lane names in the gutter.
      const x = keepLeft ? Math.max(x0, GUT + w / 2) : x0;
      els.push(
        <g id={id} transform={translate(x, y)} dragologyZIndex={"/3"} dragologyTransition={false}>
          <rect transform={translate(-w / 2, -h)} width={w} height={h} rx={Math.min(11, h / 2)} fill="#fff" stroke={tone === "guard" ? C.no : tone === "timer" ? C.time : C.line} strokeWidth={1.2} />
          <g transform={translate(-w / 2 + 12, -h + 16.5)}>
            {lines.map((l, i) => (
              <text transform={translate(0, i * 15)} fontSize={11.5} fill={tone === "guard" ? C.no : tone === "timer" ? C.time : C.muted} dragologyKey={`l${i}`}>
                {l}
              </text>
            ))}
          </g>
        </g>,
      );
    };
    if (tt.pose && tt.last === "refused" && tt.notice) bubble(`bb-${tt.pose.lane}-${tt.drag?.aim}`, tt.pose.x, tt.pose.y - 16, tt.notice.text, tt.notice.tone);
    else if (tt.notice && !tt.drag) {
      const L = laneByKey.get(tt.notice.lane);
      if (L) bubble(`nt-${tt.notice.lane}`, headX, L.y - 17, tt.notice.text, tt.notice.tone, true);
    }

    return (
      <g>
        {els}
        {knob}
      </g>
    );
  };
}

function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && (line + " " + word).length > max) {
      out.push(line);
      line = word;
    } else line = line ? line + " " + word : word;
  }
  return line ? [...out, line] : out;
}

