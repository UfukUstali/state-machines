// The Navigator's canvas: one Dragology draggable whose layout is a function
// of where each token is. A lane per machine: the current state large in the
// middle, the next steps fanned out to the right (labelled by their event and
// who sends it), the last two steps trailing off to the left. Every card keeps
// its id as its role changes, so a step is the whole picture sliding along:
// the target grows into the middle, the old middle shrinks into the trail.
import { inOrder, param, scale, translate, type Draggable, type DragSpecBuilder, type SetState } from "dragology";
import type { ReactElement } from "react";
import type { Manifest, Row, Scenario, World } from "../../model/types";
import { arrowsFrom, entityType, machinesOn, manifest, senderOf, stateOf } from "../../model/world";
import {
  advanceLogged, formatClock, formatSpan, msAt, relatedTables, targetsFor, timeScale, timerProgress, tokenId,
  type Line, type SB, type Target, type Tone,
} from "./nav";

export const C = {
  paper: "#f6f5f2",
  panel: "#ffffff",
  frame: "#e8e5e0",
  node: "#ffffff",
  nodeLine: "#d6d1ca",
  edge: "#cfcac3",
  text: "#36322e",
  muted: "#8b857d",
  faint: "#b8b3ac",
  ink: "#26231f",
  ok: "#2f8a62",
  okSoft: "#eaf5ef",
  no: "#c4472f",
  noSoft: "#fcf1ee",
  time: "#6b5bd6",
  timeSoft: "#efecfc",
};
export const MONO = 'ui-monospace, "SF Mono", Menlo, monospace';

// ---------- geometry ----------

export type Slot = { key: string; table: string; machine: string; main: boolean; x: number; y: number; w: number; h: number; s: number };
export type Geo = { slots: Slot[]; W: number; H: number; track: { x0: number; x1: number; y: number } };
export type Api = { pathTo: (slot: string, kind: string) => void; setState?: SetState<SB>; dragging?: () => boolean };

export const HEAD = 30;
const TRACK_H = 64;
const CW = 140;
const CH = 46;
const K_CENTRE = 1.32;

/** The most next steps any state of this machine fans out to. */
function maxFan(m: Manifest): number {
  return Math.max(1, ...m.states.map((s) => new Set(arrowsFrom(m, s.kind).filter((t) => t.to !== null).map((t) => t.to)).size));
}

/** Lanes: the entity's own machines share the height; children get short lanes underneath. */
export function arrange(scenario: Scenario, focus: string, W: number, H: number): Geo {
  const pad = 16;
  const gap = 12;
  const parent = entityType(scenario, focus)?.parent;
  const main = machinesOn(scenario, focus).map((m) => ({ table: focus, machine: m.name }));
  const kids = relatedTables(scenario, focus)
    .filter((t) => t !== focus && t !== parent)
    .flatMap((t) => machinesOn(scenario, t).map((m) => ({ table: t, machine: m.name })));
  const availH = H - TRACK_H - pad - 10;
  const need = (machine: string) => HEAD + maxFan(manifest(scenario, machine)) * 62 + 40;
  // Height goes by how much each lane has to fan out, children weighted down.
  const items = [...main.map((it) => ({ ...it, main: true })), ...kids.map((it) => ({ ...it, main: false }))];
  const weights = items.map((it) => need(it.machine) * (it.main ? 1 : 0.6));
  const total = weights.reduce((a, b) => a + b, 0);
  const free = availH - gap * (items.length - 1);
  const slots: Slot[] = [];
  let y = pad;
  items.forEach((it, i) => {
    const h = Math.max(it.main ? 160 : 120, (free * weights[i]) / total);
    const fitS = (h - HEAD) / (need(it.machine) - HEAD);
    const s = it.main ? Math.min(1.15, fitS, (W - pad * 2) / 1000) : Math.min(0.8, fitS);
    slots.push({ key: `sl-${it.machine}`, ...it, x: pad, y, w: W - pad * 2, h, s });
    y += h + gap;
  });
  return { slots, W, H, track: { x0: 150, x1: W - 48, y: H - TRACK_H / 2 - 4 } };
}

/** The newest row of a lane's table that has this machine. */
export function rowFor(world: World, slot: Slot): Row | undefined {
  return Object.values(world.rows)
    .filter((r) => r.table === slot.table && r.states[slot.machine])
    .sort((a, b) => b.createdAt - a.createdAt || b._id.localeCompare(a._id))[0];
}

/** The machine's moves (not stay-put loops, not refusals), oldest first. */
export function movesOf(row: Row, machine: string) {
  return row.history.filter((h) => h.machine === machine && !h.refused && (h.to !== h.from || h.from === "start"));
}

// ---------- the plan for one lane ----------

type Role = "centre" | "fan" | "alt" | "trail0" | "trail1" | "peek" | "exit" | "exitL";
/** `alts`: how many other places this card's event could land, shown as small chips beside it. */
type Card = { id: string; kind: string; role: Role; x: number; y: number; k: number; op: number; target?: Target; final: boolean; emerge?: string; alts?: number; via?: string };
type Edge = { id: string; ax: number; ay: number; bx: number; by: number; event: string; sender: string; trail: boolean; tone: Tone; aimed: boolean; op: number; s: number };
type Loop = { id: string; x: number; y: number; w: number; target: Target };
type Plan = {
  slot: Slot;
  lk: string;
  row: Row;
  m: Manifest;
  kind: string;
  final: boolean;
  cards: Card[];
  edges: Edge[];
  loops: Loop[];
  start?: { x: number; y: number; op: number };
  token: { x: number; y: number };
  centre: { x: number; y: number; k: number };
  targets: Target[];
  frozen: boolean;
  aim?: string;
};

function plan(sb: SB, view: World, slot: Slot): Plan | undefined {
  const frozen = sb.drag?.lane === slot.key;
  const world = frozen ? sb.drag!.world : view;
  const row = rowFor(world, slot);
  if (!row) return;
  const m = manifest(world, slot.machine);
  const kind = row.states[slot.machine].kind;
  const final = !!stateOf(m, kind)?.final;
  const lk = `${row._id}-${slot.machine}`;
  const targets = frozen ? sb.drag!.targets : targetsFor({ ...sb, world }, row._id, slot.machine);
  const s = slot.s;
  const cy = slot.y + HEAD + (slot.h - HEAD) / 2;
  const cx = slot.x + slot.w * 0.4;
  const fanX = slot.x + slot.w * 0.69;
  const t0X = cx - slot.w * 0.245;
  const t1X = Math.max(slot.x + CW * 0.3 * s + 14, cx - slot.w * 0.37);
  const kc = K_CENTRE * s;

  const used = new Set<string>();
  const claim = (id: string, fallback: string) => {
    const pick = used.has(id) ? fallback : id;
    used.add(pick);
    return pick;
  };
  const cards: Card[] = [];
  const edges: Edge[] = [];
  const isFinal = (k: string) => !!stateOf(m, k)?.final;

  cards.push({ id: claim(`cd-${lk}-${kind}`, `cc-${lk}`), kind, role: "centre", x: cx, y: cy, k: kc, op: 1, final });

  // The fan: one card per next state, in the order the machine declares them.
  // When an event could land in several states (guarded alternatives), only the
  // one it would take right now gets a slot; the others sit beside it as chips.
  const steps = targets.filter((t) => !t.loop);
  const fan = steps.filter((t) => t.tone !== "order" || !steps.some((p) => p.event === t.event && p.tone !== "order"));
  const alts = steps.filter((t) => !fan.includes(t));
  const spacing = (n: number) => Math.min(62 * s, (slot.h - HEAD - 12) / Math.max(1, n));
  const fanY = (i: number, n: number) => cy + (i - (n - 1) / 2) * spacing(n);
  const aim = frozen ? sb.drag!.aim : undefined;
  fan.forEach((t, i) => {
    const y = fanY(i, fan.length);
    const aimed = aim === t.key;
    const id = claim(`cd-${lk}-${t.key}`, `cf-${lk}-${t.key}`);
    const mine = alts.filter((a) => a.event === t.event);
    cards.push({ id, kind: t.key, role: "fan", x: fanX, y, k: s, op: aim && !aimed ? 0.45 : 1, target: t, final: isFinal(t.key), emerge: `cd-${lk}-${kind}`, alts: mine.length });
    mine.forEach((a, j) => {
      const ka = 0.62 * s;
      cards.push({
        id: claim(`cd-${lk}-${a.key}`, `ca-${lk}-${a.key}`),
        kind: a.key,
        role: "alt",
        x: fanX + (CW * s) / 2 + 18 * s + (CW * ka) / 2,
        y: y + (j - (mine.length - 1) / 2) * 34 * s,
        k: ka,
        op: aim === a.key ? 1 : aim ? 0.35 : 0.8,
        target: a,
        final: isFinal(a.key),
        emerge: id,
      });
    });
    const sender = senderOf(m, t.event ?? "", kind);
    const due = t.tone === "timer" ? row.timers[slot.machine]?.find((x) => x.event === t.event)?.dueAt : undefined;
    edges.push({
      id: claim(`ed-${lk}-${kind}-${t.key}`, `ef-${lk}-${t.key}`),
      ax: cx + (CW * kc) / 2,
      ay: cy,
      bx: fanX - (CW * s) / 2,
      by: y,
      event: (t.tone === "timer" ? "◷ " : "") + (t.event ?? ""),
      sender: t.tone === "timer" ? (due !== undefined ? (due > world.now ? `in ${formatSpan(due - world.now)}` : "due now") : "timer") : sender,
      trail: false,
      tone: t.tone,
      aimed,
      op: aim && !aimed ? 0.4 : 1,
      s,
    });
  });

  // The trail: where it came from, the last two moves, fading.
  const moves = movesOf(row, slot.machine);
  const n = moves.length;
  const k0 = 0.76 * s, k1 = 0.6 * s;
  let start: Plan["start"];
  const trailCard = (kindAt: string, role: "trail0" | "trail1", x: number, k: number, op: number, hist: number) => {
    if (kindAt === "start") {
      start = { x, y: cy, op };
      return;
    }
    cards.push({ id: claim(`cd-${lk}-${kindAt}`, `ec-${lk}-${hist}`), kind: kindAt, role, x, y: cy, k, op, final: isFinal(kindAt) });
  };
  const trailEdge = (mv: (typeof moves)[number], ax: number, bx: number, op: number, hist: number) =>
    edges.push({ id: claim(`ed-${lk}-${mv.from}-${mv.to}`, `et-${lk}-${hist}`), ax, ay: cy, bx, by: cy, event: mv.event, sender: mv.by, trail: true, tone: "ok", aimed: false, op, s });
  if (n >= 1) {
    trailCard(moves[n - 1].from, "trail0", t0X, k0, 0.8, n - 1);
    trailEdge(moves[n - 1], moves[n - 1].from === "start" ? t0X + 6 * s : t0X + (CW * k0) / 2, cx - (CW * kc) / 2, 0.85, n - 1);
  }
  if (n >= 2) {
    trailCard(moves[n - 2].from, "trail1", t1X, k1, 0.45, n - 2);
    trailEdge(moves[n - 2], moves[n - 2].from === "start" ? t1X + 6 * s : t1X + (CW * k1) / 2, t0X - (CW * k0) / 2, 0.5, n - 2);
  }

  // Peek: aiming at a step (or resting the pointer on one) previews where that
  // state goes next, small and off to the right, each with the event that leads there.
  const look = aim ?? (!sb.drag && sb.look?.lane === slot.key ? sb.look.key : undefined);
  if (look) {
    const t = fan.find((x) => x.key === look && (x.tone === "ok" || (!aim && x.tone === "timer")) && !alts.some((a) => a.event === x.event));
    if (t) {
      const ay = fanY(fan.indexOf(t), fan.length);
      const next = [...new Set(arrowsFrom(m, t.key).filter((x) => x.to !== null).map((x) => x.to!))].filter((k) => !used.has(`cd-${lk}-${k}`));
      const gap = Math.min(40 * s, (slot.h - HEAD - 8) / Math.max(1, next.length));
      next.forEach((k, j) => {
        const y = Math.max(slot.y + HEAD + gap / 2, Math.min(slot.y + slot.h - gap / 2, ay + (j - (next.length - 1) / 2) * gap));
        const via = [...new Set(arrowsFrom(m, t.key).filter((x) => x.to === k).map((x) => x.event))].join(" · ");
        const px = fanX + (CW * s) / 2 + 150 * s;
        cards.push({ id: claim(`cd-${lk}-${k}`, `cp-${lk}-${k}`), kind: k, role: "peek", x: px, y, k: 0.6 * s, op: 0.75, final: isFinal(k), emerge: `cd-${lk}-${t.key}`, via });
        edges.push({ id: `ep-${lk}-${k}`, ax: fanX + (CW * s) / 2, ay, bx: px - (CW * 0.6 * s) / 2, by: y, event: "", sender: "", trail: true, tone: "ok", aimed: false, op: 0.7, s });
      });
    }
  }

  // Exits: last step's other options slide left with the picture and fade, and the
  // oldest trail state slides off the left edge. Only matters for the frame after a step.
  if (!frozen && n >= 1 && moves[n - 1].from !== "start") {
    const prev = moves[n - 1].from;
    const prevFan = [...new Set(arrowsFrom(m, prev).filter((x) => x.to !== null).map((x) => x.to!))];
    prevFan.forEach((k, i) => {
      if (used.has(`cd-${lk}-${k}`)) return;
      used.add(`cd-${lk}-${k}`);
      cards.push({ id: `cd-${lk}-${k}`, kind: k, role: "exit", x: cx, y: fanY(i, prevFan.length), k: 0.8 * s, op: 0, final: isFinal(k) });
    });
    if (n >= 3 && moves[n - 3].from !== "start" && !used.has(`cd-${lk}-${moves[n - 3].from}`)) {
      const k = moves[n - 3].from;
      used.add(`cd-${lk}-${k}`);
      cards.push({ id: `cd-${lk}-${k}`, kind: k, role: "exitL", x: t1X - slot.w * 0.12, y: cy, k: 0.45 * s, op: 0, final: isFinal(k) });
    }
  }

  // Stay-put events sit just under the middle card, as small pills you can drop on.
  const loops: Loop[] = [];
  const loopTs = targets.filter((t) => t.loop);
  const lw = loopTs.map((t) => (labelW(t.event ?? "") + 24) * s);
  let lx = cx - (lw.reduce((a, b) => a + b, 0) + 8 * s * (lw.length - 1)) / 2;
  loopTs.forEach((t, i) => {
    loops.push({ id: `lp-${lk}-${t.event}`, x: lx + lw[i] / 2, y: cy + (CH * kc) / 2 + 34 * s, w: lw[i] / s, target: t });
    lx += lw[i] + 8 * s;
  });

  // The token straddles the bottom edge of whichever card it's on.
  let token = { x: cx, y: cy + (CH * kc) / 2 };
  const pose = sb.pose && sb.pose.tokenId === tokenId(row._id, slot.machine) ? sb.pose.key : frozen && aim ? aim : undefined;
  if (pose) {
    const c = cards.find((x) => (x.role === "fan" || x.role === "alt") && x.kind === pose);
    const l = loops.find((x) => x.target.key === pose);
    if (c) token = { x: c.x, y: c.y + (CH * c.k) / 2 };
    else if (l) token = { x: l.x, y: l.y };
  }
  return { slot, lk, row, m, kind, final, cards, edges, loops, start, token, centre: { x: cx, y: cy, k: kc }, targets, frozen, aim };
}

const labelW = (text: string) => Math.ceil(text.length * 6.4 + 4);

// ---------- styles ----------

function cardStyle(c: Card, dragging: boolean) {
  const t = c.target;
  if (c.role === "centre") return { fill: C.node, stroke: C.ink, sw: 1.4, dash: "0", name: C.ink, weight: 650 };
  if ((c.role !== "fan" && c.role !== "alt") || !t) return { fill: C.paper, stroke: C.nodeLine, sw: 1, dash: "0", name: C.muted, weight: 500 };
  switch (t.tone) {
    case "ok":
      return { fill: C.node, stroke: dragging ? C.ok : C.nodeLine, sw: dragging ? 1.4 : 1.1, dash: "0", name: C.text, weight: 550 };
    case "timer":
      return { fill: C.node, stroke: C.time, sw: 1.1, dash: "4 3", name: C.text, weight: 550 };
    case "sender":
      return { fill: C.paper, stroke: C.faint, sw: 1, dash: "4 3", name: C.muted, weight: 500 };
    default:
      return { fill: C.paper, stroke: C.faint, sw: 1, dash: "4 3", name: C.faint, weight: 500 };
  }
}

const toneColor: Record<Tone, string> = { ok: C.ok, guard: C.no, order: C.no, sender: C.muted, timer: C.time };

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

function arc(p: number, r = 5.5): string {
  if (p <= 0.001) return `M0,${-r}`;
  if (p >= 0.999) return `M0,${-r} A${r},${r} 0 1 1 0,${r} A${r},${r} 0 1 1 0,${-r}`;
  const a = p * Math.PI * 2;
  return `M0,${-r} A${r},${r} 0 ${p > 0.5 ? 1 : 0} 1 ${r * Math.sin(a)},${-r * Math.cos(a)}`;
}

function dataLine(row: Row, machine: string): string {
  const st = row.states[machine];
  const parts = Object.entries(st?.data ?? {}).map(([k, v]) => `${k}: ${typeof v === "number" && v > 1e12 ? "…" : JSON.stringify(v)}`);
  return `{ kind: "${st?.kind}"${parts.length ? ", " + parts.join(", ") : ""} }`;
}

// ---------- the draggable ----------

const viewCache = new WeakMap<World, Map<number, World>>();
function viewOf(sb: SB): World {
  if (sb.scrub <= 0) return sb.world;
  const ms = Math.round(msAt(timeScale(sb.world), sb.scrub));
  let m = viewCache.get(sb.world);
  if (!m) viewCache.set(sb.world, (m = new Map()));
  if (!m.has(ms)) {
    if (m.size > 400) m.clear();
    m.set(ms, advanceLogged(sb.world, ms, sb.off).world);
  }
  return m.get(ms)!;
}

const clean = (sb: SB): SB => ({ ...sb, drag: undefined, pose: undefined, notice: undefined, last: undefined, look: undefined });
const SLIDE = { easing: "cubic-out" as const, duration: 560 };

function tokenSpec(d: DragSpecBuilder<SB>, sb: SB, p: Plan) {
  const tid = tokenId(p.row._id, p.slot.machine);
  const targets = p.targets;
  const base = clean(sb);
  const info = (aim?: string): SB["drag"] => ({ lane: p.slot.key, tokenId: tid, rowId: p.row._id, machine: p.slot.machine, from: p.kind, world: sb.world, aim, targets });
  const cands: SB[] = targets.map((t) =>
    t.tone === "ok" && t.result
      ? { ...base, world: t.result.world, last: t.result.last, drag: info(t.key), pose: t.loop ? { tokenId: tid, key: t.key, tone: "ok" } : undefined }
      : { ...base, drag: info(t.key), pose: { tokenId: tid, key: t.key, tone: t.tone, reason: t.reason, guard: t.guard }, last: { kind: "refused", name: p.row.name, machine: p.slot.machine, event: t.event, reason: t.reason ?? "", tone: t.tone, guard: t.guard } },
  );
  const home: SB = { ...base, drag: info(), last: { kind: "none" } };
  return d
    .closest(cands)
    .whenFar(home, { gap: 64 })
    .withFloating()
    .changeResult((r) => ({
      dropTransition: r.dropState.last?.kind === "step" ? SLIDE : { easing: "elastic-out", duration: 820 },
    }))
    .onDrop((s) => ({
      ...s,
      drag: undefined,
      pose: undefined,
      notice: s.last?.kind === "refused" ? { tokenId: tid, text: s.last.reason, tone: s.last.tone } : undefined,
    }));
}

function timeSpec(d: DragSpecBuilder<SB>, sb: SB) {
  const base = clean(sb);
  const scaleNow = timeScale(sb.world);
  return d
    .vary({ ...base, scrub: 0.02 }, param("scrub"), { constraint: (s: SB) => inOrder([0, s.scrub, 1]) })
    .onDrop((s) => {
      const ms = msAt(scaleNow, s.scrub);
      if (ms < 500) return { ...s, scrub: 0, last: { kind: "none" } };
      const adv = advanceLogged(sb.world, ms, sb.off);
      return { ...s, world: adv.world, scrub: 0, last: { kind: "time", ms, lines: adv.lines } };
    })
    .withDropTransition(SLIDE);
}

export function makeScene(geo: Geo, api: { current: Api }): Draggable<SB> {
  return ({ state: sb, d, draggedId, isTracking, setState }) => {
    // Dragology also renders with a stand-in setState that throws (previews, spring
    // origins). Keep hold of the real one, for clicks, hovers and map routes.
    if (!String(setState).includes("should not have been called")) api.current.setState = setState;
    const scaleNow = timeScale(sb.world);
    const { x0, x1 } = geo.track;
    const knobX = x0 + sb.scrub * (x1 - x0);
    const scrubMs = sb.scrub > 0 ? msAt(scaleNow, sb.scrub) : 0;
    const knob = (
      <g id="knob" transform={translate(knobX, geo.track.y)} dragologyZIndex={draggedId === "knob" ? "/1" : 9} dragologyOnDrag={() => timeSpec(d, sb)} style={{ cursor: "ew-resize" }}>
        <circle r={16} fill={C.time} opacity={0.12} />
        <circle r={9} fill={C.time} />
        <circle r={3} fill="#fff" />
      </g>
    );
    if (isTracking && draggedId === "knob") return <g>{knob}</g>;
    const view = viewOf(sb);
    const plans = geo.slots.map((sl) => plan(sb, view, sl));
    const tokenOf = new Map(plans.filter((p): p is Plan => !!p).map((p) => [p.row._id, p]));
    // Rows a drag candidate would move, so their lanes light up mid-drag.
    const touched = new Set(sb.drag && sb.last?.kind === "step" ? sb.last.lines.map((l: Line) => `${l.rowId}:${l.machine}`) : []);

    const glowEls: ReactElement[] = [];
    const edgeEls: ReactElement[] = [];
    const cardEls: ReactElement[] = [];
    const tokenEls: ReactElement[] = [];
    const linkEls: ReactElement[] = [];
    const bubbleEls: ReactElement[] = [];

    geo.slots.forEach((sl, i) => {
      const p = plans[i];
      const lit = !!p && sb.drag?.lane !== sl.key && touched.has(`${p.row._id}:${sl.machine}`);
      glowEls.push(
        <g id={`lg-${sl.key}`} dragologyZIndex={0}>
          <rect transform={translate(sl.x - 3, sl.y - 3)} width={sl.w + 6} height={sl.h + 6} rx={17} fill={C.okSoft} fillOpacity={lit ? 0.3 : 0} stroke={C.ok} strokeOpacity={lit ? 0.7 : 0} strokeWidth={1.5} />
        </g>,
      );
    });

    for (const p of plans) {
      if (!p) continue;
      const s = p.slot.s;
      const dragging = !!sb.drag && sb.drag.lane === p.slot.key;
      const parent = p.row.parentId ? tokenOf.get(p.row.parentId) : undefined;
      const emergeTok = parent && !p.slot.main ? tokenId(parent.row._id, parent.slot.machine) : undefined;

      // ---------- edges ----------
      for (const e of p.edges) {
        const fs = e.trail ? 9.5 * Math.min(1, Math.max(0.8, s)) : 10.5 * Math.max(0.8, s);
        const lw = labelW(e.event) * (fs / 10.5);
        // Bend first, then run straight into the card for as long as the label needs,
        // so the event above and the sender below stay clear of the line.
        const span = e.bx - e.ax;
        const run = e.trail ? span / 2 : Math.max(Math.min(lw + 22 * s, span - 44 * s), Math.min(span * 0.4, span - 44 * s));
        const mx = e.bx - run;
        const dx = Math.max(8, (mx - e.ax) / 2);
        const dPath = `M${e.ax},${e.ay} C${e.ax + dx},${e.ay} ${mx - dx},${e.by} ${mx},${e.by} L${e.bx},${e.by}`;
        const ah = 5.5 * Math.max(0.6, s);
        const head = `M${e.bx},${e.by} L${e.bx - ah},${e.by - ah * 0.55} L${e.bx - ah},${e.by + ah * 0.55} Z`;
        const refused = e.tone === "guard" || e.tone === "order";
        const evColor = e.trail ? C.faint : e.aimed ? C.ink : e.tone === "timer" ? C.time : refused || e.tone === "sender" ? C.faint : C.text;
        const stroke = e.aimed ? C.ink : e.trail ? C.frame : e.tone === "timer" ? "#cbc4f2" : C.edge;
        // Fan labels hug the target card; trail labels sit mid-line. Both end-anchored so they slide cleanly.
        const lx = e.trail ? (e.ax + e.bx) / 2 + lw / 2 : e.bx - 9 * s;
        // A trail label that can't fit between its two cards is left out rather than run under them.
        const fits = !e.trail || lw <= e.bx - e.ax - 10;
        edgeEls.push(
          <g id={e.id} dragologyZIndex={1} opacity={e.op}>
            <path d={dPath} fill="none" stroke={stroke} strokeWidth={e.aimed ? 1.8 : 1.2} strokeDasharray={refused || e.tone === "sender" ? "3 3" : "0"} />
            <path d={head} fill={stroke} />
            <text transform={translate(lx, e.by - 6 * Math.max(0.8, s))} textAnchor="end" fontFamily={MONO} fontSize={fs} fontWeight={e.aimed ? 650 : 500} fill={evColor} opacity={fits ? 1 : 0}>
              {e.event}
            </text>
            <text transform={translate(lx, e.by + 13 * Math.max(0.8, s))} textAnchor="end" fontSize={fs} fill={e.tone === "timer" ? C.time : C.faint} opacity={e.trail ? 0 : 0.95}>
              {e.sender}
            </text>
          </g>,
        );
      }

      // ---------- cards ----------
      for (const c of p.cards) {
        const st = cardStyle(c, dragging && !!sb.drag);
        const aimed = (c.role === "fan" || c.role === "alt") && p.aim === c.kind;
        const tone = c.target?.tone;
        const fill = aimed ? (tone === "ok" ? C.okSoft : tone === "timer" ? C.timeSoft : C.noSoft) : st.fill;
        const stroke = aimed ? (tone ? toneColor[tone] : C.ink) : st.stroke;
        const fan = c.role === "fan" || c.role === "alt";
        const refused = fan && tone !== "ok";
        const reason = refused ? wrap(c.target?.reason ?? "", 34) : [];
        const interactive = c.role === "fan" || c.role === "alt";
        // Hover text stays the same size on screen whatever the card's scale.
        const hs = (10.5 * Math.max(0.85, s)) / c.k;
        const t = c.target;
        cardEls.push(
          <g
            id={c.id}
            className="nv-card"
            transform={translate(c.x, c.y) + scale(c.k)}
            dragologyZIndex={c.role === "centre" ? 3 : 2}
            dragologyEmergeFrom={c.emerge ?? emergeTok}
            opacity={c.op}
            pointerEvents={c.op > 0.05 && c.role !== "peek" ? "auto" : "none"}
            style={{ cursor: interactive ? "pointer" : "default" }}
            onMouseEnter={() => {
              if (c.role !== "fan" || api.current.dragging?.()) return;
              const lane = p.slot.key;
              api.current.setState?.((prev) => (prev.look?.lane === lane && prev.look.key === c.kind ? prev : { ...prev, look: { lane, key: c.kind }, last: undefined }), { transition: 220 });
            }}
            onMouseLeave={() => {
              if (c.role !== "fan" || api.current.dragging?.()) return;
              api.current.setState?.((prev) => (prev.look?.key === c.kind ? { ...prev, look: undefined, last: undefined } : prev), { transition: 180 });
            }}
            onClick={() => {
              if (!interactive || !t || !api.current.setState || sb.scrub) return;
              const tid = tokenId(p.row._id, p.slot.machine);
              if (t.tone === "ok" && t.result) api.current.setState({ ...clean(sb), world: t.result.world, last: t.result.last }, { transition: SLIDE });
              else api.current.setState({ ...clean(sb), last: { kind: "refused", name: p.row.name, machine: p.slot.machine, event: t.event, reason: t.reason ?? "", tone: t.tone, guard: t.guard }, notice: { tokenId: tid, text: t.reason ?? "", tone: t.tone } });
            }}
          >
            <rect transform={translate(-CW / 2, -CH / 2 + 3)} width={CW} height={CH} rx={12} fill="#2a2016" opacity={c.role === "centre" ? 0.06 : 0} />
            <rect transform={translate(-CW / 2, -CH / 2)} width={CW} height={CH} rx={11} fill={fill} stroke={stroke} strokeWidth={((aimed ? 1.8 : st.sw) * Math.max(0.75, s)) / c.k} strokeDasharray={aimed && tone === "ok" ? "0" : st.dash} />
            <rect transform={translate(-CW / 2 + 3.5, -CH / 2 + 3.5)} width={CW - 7} height={CH - 7} rx={8} fill="none" stroke={stroke} strokeWidth={0.8} opacity={c.final ? 0.8 : 0} />
            <text transform={translate(0, c.role === "centre" || aimed ? -1 : 4.5)} textAnchor="middle" fontSize={c.role === "centre" ? 13.5 : 13} fontWeight={st.weight} fill={aimed && tone === "ok" ? C.ink : st.name}>
              {c.kind}
            </text>
            <text transform={translate(0, -CH / 2 - 6)} textAnchor="middle" fontFamily={MONO} fontSize={hs * 0.9} fill={C.muted} opacity={c.role === "peek" ? 1 : 0}>
              {c.via ?? ""}
            </text>
            {/* Revealed on hover (CSS): why a step is refused, or the row's data. */}
            <g className="nv-hover" pointerEvents="none">
              <text transform={translate(CW / 2 + 10, reason.length > 1 ? -hs * 0.24 : hs * 0.38)} fontSize={hs} fill={tone === "timer" ? C.time : tone === "sender" ? C.muted : C.no} opacity={refused ? 1 : 0}>
                {reason[0] ?? ""}
              </text>
              <text transform={translate(CW / 2 + 10, hs * 1.05)} fontSize={hs} fill={tone === "timer" ? C.time : tone === "sender" ? C.muted : C.no} opacity={refused ? 1 : 0}>
                {reason.slice(1).join(" ")}
              </text>
              <text transform={translate(0, -CH / 2 - 9)} textAnchor="middle" fontFamily={MONO} fontSize={8} fill={C.muted} opacity={c.role === "centre" ? 1 : 0}>
                {c.role === "centre" ? dataLine(p.row, p.slot.machine) : ""}
              </text>
            </g>
          </g>,
        );
      }

      // ---------- loops ----------
      for (const l of p.loops) {
        const aimed = p.aim === l.target.key;
        const tone = l.target.tone;
        const col = tone === "ok" ? C.muted : tone === "timer" ? C.time : C.faint;
        cardEls.push(
          <g id={l.id} transform={translate(l.x, l.y) + scale(s)} dragologyZIndex={2} dragologyEmergeFrom={emergeTok}>
            <rect transform={translate(-l.w / 2, -11)} width={l.w} height={22} rx={11} fill={aimed ? (tone === "ok" ? C.okSoft : C.noSoft) : C.paper} stroke={aimed ? toneColor[tone] : tone === "ok" && dragging ? C.ok : C.frame} strokeDasharray={tone === "ok" ? "0" : "3 3"} />
            <text transform={translate(0, 3.8)} textAnchor="middle" fontFamily={MONO} fontSize={10} fill={col}>
              {(tone === "timer" ? "◷ " : "↻ ") + (l.target.event ?? "")}
            </text>
          </g>,
        );
      }

      // ---------- start dot and end mark ----------
      cardEls.push(
        <g id={`s0-${p.lk}`} transform={translate(p.start?.x ?? p.centre.x, p.start?.y ?? p.centre.y)} opacity={p.start ? p.start.op : 0} dragologyZIndex={2}>
          <circle r={5 * s} fill={C.faint} />
        </g>,
      );
      const endX = p.centre.x + (CW * p.centre.k) / 2;
      cardEls.push(
        <g id={`end-${p.lk}`} transform={translate(endX, p.centre.y)} opacity={p.final ? 1 : 0} dragologyZIndex={2} pointerEvents="none">
          <line x1={0} x2={48 * s} stroke={C.frame} strokeWidth={1.2} />
          <circle transform={translate(56 * s, 0)} r={6 * s} fill="none" stroke={C.faint} strokeWidth={1.2} />
          <circle transform={translate(56 * s, 0)} r={2.6 * s} fill={C.faint} />
          <text transform={translate(70 * s, 4)} fontSize={11.5 * Math.max(0.8, s)} fill={C.faint}>
            done
          </text>
        </g>,
      );

      // ---------- token ----------
      const tid = tokenId(p.row._id, p.slot.machine);
      const prog = timerProgress(view, p.row, p.slot.machine);
      const name = p.row.name.length > 14 ? p.row.name.slice(0, 13) + "…" : p.row.name;
      const hasRing = !!prog;
      const w = Math.ceil(name.length * 6.6 + 24 + (hasRing ? 15 : 0));
      const dragged = draggedId === tid;
      const canDrag = !p.final && !sb.scrub;
      tokenEls.push(
        <g
          id={tid}
          transform={translate(p.token.x, p.token.y) + scale(s * (dragged ? 1.08 : 1))}
          dragologyZIndex={dragged ? "/2" : 6}
          dragologyOnDrag={canDrag ? () => tokenSpec(d, sb, p) : undefined}
          dragologyEmergeFrom={emergeTok}
          style={{ cursor: canDrag ? (dragged ? "grabbing" : "grab") : "default" }}
        >
          <rect transform={translate(-w / 2 + 1, -11 + (dragged ? 5 : 2))} width={w - 2} height={22} rx={11} fill="#000" opacity={dragged ? 0.16 : 0.08} />
          <rect transform={translate(-w / 2 - 3.5, -14.5)} width={w + 7} height={29} rx={14.5} fill="none" pathLength={1} strokeDasharray={sb.scrub > 0 && hasRing ? `${prog?.p ?? 0} 1` : "1 0"} stroke={C.time} strokeWidth={2.4} strokeLinecap="round" opacity={sb.scrub > 0 && hasRing ? 1 : 0} />
          <rect transform={translate(-w / 2, -11)} width={w} height={22} rx={11} fill={p.final ? "#6f6a64" : C.ink} />
          <text transform={translate(hasRing ? -7.5 : 0, 4)} textAnchor="middle" fontSize={11.5} fontWeight={600} fill="#fff">
            {name}
          </text>
          <g transform={translate(w / 2 - 12, 0)} opacity={hasRing ? 1 : 0}>
            <circle r={5.5} fill="none" stroke="#fff" strokeOpacity={0.22} strokeWidth={2} />
            <path d={arc(prog?.p ?? 0)} fill="none" stroke="#b9adff" strokeWidth={2} strokeLinecap="round" />
          </g>
        </g>,
      );

      // ---------- the link to a parent's token ----------
      if (parent && !p.slot.main) {
        const a = parent.token, b = p.token;
        const dy = (b.y - a.y) / 2;
        linkEls.push(
          <g id={`ln-${p.slot.key}`} dragologyZIndex={1} pointerEvents="none">
            <path d={`M${a.x},${a.y + 11} C${a.x},${a.y + dy} ${b.x},${b.y - dy} ${b.x},${b.y - 11 * s}`} fill="none" stroke={C.faint} strokeWidth={1} strokeDasharray="2 3" opacity={0.8} />
          </g>,
        );
      }
    }

    // ---------- bubbles: why a step refuses ----------
    const bubble = (id: string, x: number, y: number, text: string, tone: Tone) => {
      const lines = wrap((tone === "timer" ? "◷ " : tone === "sender" ? "↗ " : "⊘ ") + text, 40);
      const w = Math.ceil(Math.max(...lines.map((l) => l.length)) * 6.4 + 28);
      const h = lines.length * 15 + 11;
      bubbleEls.push(
        <g id={id} transform={translate(x, y)} dragologyZIndex={"/3"} dragologyTransition={false} pointerEvents="none">
          <rect transform={translate(-w / 2, -h)} width={w} height={h} rx={Math.min(12, h / 2)} fill="#fff" stroke={toneColor[tone]} strokeWidth={1.2} />
          <g transform={translate(-w / 2 + 13, -h + 16.5)}>
            {lines.map((l, i) => (
              <text transform={translate(0, i * 15)} fontSize={11.5} fill={tone === "sender" ? C.muted : toneColor[tone]}>
                {l}
              </text>
            ))}
          </g>
        </g>,
      );
    };
    if (sb.pose?.reason && sb.drag) {
      const p = plans.find((x) => x && x.slot.key === sb.drag!.lane);
      const c = p?.cards.find((x) => (x.role === "fan" || x.role === "alt") && x.kind === sb.pose!.key);
      const l = p?.loops.find((x) => x.target.key === sb.pose!.key);
      if (c) bubble(`bb-${sb.pose.key}`, c.x, c.y - (CH * c.k) / 2 - 10, sb.pose.reason, sb.pose.tone);
      else if (l) bubble(`bb-${sb.pose.key}`, l.x, l.y + 40, sb.pose.reason, sb.pose.tone);
    }
    if (sb.notice) {
      const p = plans.find((x) => x && tokenId(x.row._id, x.slot.machine) === sb.notice!.tokenId);
      if (p) {
        // Kept left of the centre card's right edge, clear of the fan's labels.
        const w = Math.ceil(Math.max(...wrap(sb.notice.text + "  ", 40).map((l) => l.length)) * 6.4 + 28);
        bubble(`nt-${sb.notice.tokenId}`, Math.min(p.token.x, p.centre.x + (CW * p.centre.k) / 2 - w / 2), p.token.y - CH * p.centre.k - 10, sb.notice.text, sb.notice.tone);
      }
    }

    // ---------- time ----------
    const elapsed = view.now - sb.t0;
    const markEls = scaleNow.marks.map((mk) => {
      const passed = scrubMs >= mk.ms;
      return (
        <g id={`mk-${Math.round(mk.ms)}`} transform={translate(x0 + mk.p * (x1 - x0), geo.track.y)}>
          <circle r={4} fill={passed ? C.time : "#fff"} stroke={C.time} strokeWidth={1.4} />
          <text transform={translate(0, 22)} textAnchor="middle" fontSize={10.5} fontFamily={MONO} fill={passed ? C.time : C.muted}>
            {formatSpan(mk.ms)}
          </text>
        </g>
      );
    });
    const track = (
      <g id="track" dragologyZIndex={8}>
        <rect transform={translate(0, geo.track.y - 30)} width={geo.W} height={64} fill={C.paper} />
        <line transform={translate(0, geo.track.y - 30)} x2={geo.W} stroke={C.frame} />
        <text transform={translate(28, geo.track.y + 5)} fontSize={13} fill={C.time}>
          ◷
        </text>
        <text transform={translate(48, geo.track.y + 5)} fontSize={14} fontFamily={MONO} fontWeight={500} fill={sb.scrub ? C.time : C.text}>
          {"+" + formatClock(elapsed)}
        </text>
        <rect transform={translate(x0, geo.track.y - 1.5)} width={x1 - x0} height={3} rx={1.5} fill="#e6e2f6" />
        <line transform={translate(x0, geo.track.y)} x2={Math.max(0, knobX - x0)} stroke={C.time} strokeWidth={3} strokeLinecap="round" />
        <g>{markEls}</g>
      </g>
    );

    return (
      <g>
        <g>{glowEls}</g>
        <g>{edgeEls}</g>
        <g>{linkEls}</g>
        <g>{cardEls}</g>
        <g>{tokenEls}</g>
        <g>{bubbleEls}</g>
        {track}
        {knob}
      </g>
    );
  };
}
