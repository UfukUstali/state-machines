// The timeline tree's model on top of the shared world: one row's life as a
// tree of snapshots. The trail is the path from the root to the head; every
// other child of a trail node is a future you left behind. Nothing here knows
// any scenario.
import type { Manifest, Row, Scenario, Transition, World } from "../../model/types";
import { arrowsFrom, entityType, inspect, isLinkEvent, machinesOn, manifest, send, senderOf, stateOf, type SendResult } from "../../model/world";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type Tone = "ok" | "timer" | "guard" | "order" | "sender";

/** One row's machine moving, as the history recorded it. */
export type Line = { rowId: string; machine: string; event: string; by: string; from: string; to: string; via?: { machine: string; rowId: string } };

export type Step = {
  kind: "birth" | "move" | "time";
  lines: Line[];
  /** The lane that was dragged, and the stub it was dropped on. */
  actor?: string;
  key?: string;
  /** For time: how far the clock moved. */
  ms?: number;
};

export type TNode = { id: string; parent?: string; world: World; step: Step; seq: number };

export type TT = {
  scenario: Scenario;
  nodes: Record<string, TNode>;
  head: string;
  focus: string;
  rowId: string;
  seq: number;
  /** Guards switched off, as `machine.guard`. The rules, not the history, so rewinding keeps them. */
  off: string[];
  /** The trail length the columns were planned for, and the lanes' height the page is centred for.
   *  Both are fixed while dragging, so drop targets hold still. */
  fit: number;
  fitH: number;
  /** Each row's settled height: a drag's preview keeps these, so lanes don't shift under the pointer. */
  slotH: Record<string, number>;
  /** 0..1 along the time ruler, only non-zero while its knob is dragged. */
  scrub: number;
  t0: number;
  /** Set on drag candidates: the lane being dragged and the stub aimed at. */
  drag?: { lane: string; aim?: string };
  /** The same, but kept through the drop mapping, so the page can follow a drag from its drop state. Never drawn. */
  hint?: { lane: string; aim?: string };
  /** Render override: draw a lane's token somewhere else (a stub's end, a wall). */
  pose?: { lane: string; x: number; y: number };
  notice?: { lane: string; text: string; tone: Tone };
  last?: "step" | "refused" | "none";
};

export const laneKey = (rowId: string, machine: string) => `${rowId}__${machine}`;
export const splitLane = (key: string) => key.split("__") as [string, string];

// ---------- tables ----------

export function createdByLink(s: Scenario): Set<string> {
  return new Set(s.manifests.flatMap((m) => m.transitions.flatMap((t) => t.creates.map((c) => s.manifests.find((x) => x.name === c.machine)!.table))));
}

/** Tables you can start a life for: they have machines, and aren't only born by a link. */
export function focusTables(s: Scenario): string[] {
  const linked = createdByLink(s);
  return s.entities.filter((e) => machinesOn(s, e.table).length && !linked.has(e.table)).map((e) => e.table);
}

// ---------- guards ----------

export const guardsOf = (m: Manifest) => Object.keys(m.guards);

/** Every row's simulated guard results follow the switches. */
export function norm(world: World, off: string[]): World {
  if (!off.length && Object.values(world.rows).every((r) => !r.failingGuards.length)) return world;
  const rows: Record<string, Row> = {};
  for (const [id, r] of Object.entries(world.rows)) {
    const failing = machinesOn(world, r.table).flatMap((m) => guardsOf(m).filter((g) => off.includes(`${m.name}.${g}`)));
    rows[id] = { ...r, failingGuards: [...new Set(failing)] };
  }
  return { ...world, rows };
}

/** Every machine whose rows can show up on a lane for this table: its own, its children's, theirs. */
export function laneMachines(s: Scenario, table: string): Manifest[] {
  const tables = [table];
  for (let i = 0; i < tables.length; i++) {
    const t = tables[i];
    const kids = [
      ...machinesOn(s, t).flatMap((m) => m.transitions.flatMap((tr) => tr.creates.map((c) => manifest(s, c.machine).table))),
      ...s.entities.filter((e) => e.parent === t).map((e) => e.table),
    ];
    for (const k of kids) if (!tables.includes(k) && tables.length < 6) tables.push(k);
  }
  return tables.flatMap((t) => machinesOn(s, t));
}

// ---------- lines ----------

/** The history each step added, in the order the steps ran. */
export function linesFrom(before: World, after: World, moved: SendResult["moved"]): Line[] {
  const used = new Map<string, number>();
  return moved.map((mv) => {
    const row = after.rows[mv.rowId];
    const start = before.rows[mv.rowId]?.history.length ?? 0;
    const fresh = row.history.slice(start).filter((h) => h.machine === mv.machine && !h.refused);
    const k = `${mv.rowId}:${mv.machine}`;
    const skip = used.get(k) ?? 0;
    used.set(k, skip + 1);
    const entry = fresh[skip];
    return { rowId: mv.rowId, machine: mv.machine, event: entry?.event ?? "?", by: entry?.by ?? "?", from: mv.from, to: mv.to, via: entry?.via };
  });
}

// ---------- birth ----------

export function startEvents(world: World | Scenario, m: Manifest): string[] {
  return [...new Set(m.transitions.filter((t) => t.from === "start" && !isLinkEvent(world, m, t.event)).map((t) => t.event))];
}

function defaultBirthEvent(world: World, table: string): string | undefined {
  const lists = machinesOn(world, table).map((m) => startEvents(world, m));
  return lists[0]?.find((e) => lists.every((l) => l.length === 0 || l.includes(e))) ?? lists.find((l) => l.length)?.[0];
}

let lives = 0;

/** A new tree: a fresh row of `focus`, born by its usual first event. */
export function freshTree(scenario: Scenario, focus: string): TT {
  const now = Date.UTC(2026, 10, 4, 9, 0, 0);
  const world: World = { scenario, now, rows: {} };
  // A row of this table belongs to a parent (a kid, a customer), so links to siblings have somewhere to go.
  const parentTable = entityType(scenario, focus)?.parent;
  let parentId: string | undefined;
  if (parentTable) {
    const type = entityType(scenario, parentTable);
    parentId = `${parentTable}-p`;
    world.rows[parentId] = { _id: parentId, table: parentTable, name: type?.names[0] ?? parentTable, createdAt: now, states: {}, timers: {}, history: [], failingGuards: [] };
  }
  const n = lives++;
  const type = entityType(scenario, focus);
  const rowId = `${focus}-l${n}`;
  world.rows[rowId] = { _id: rowId, table: focus, name: type?.names[n % (type?.names.length || 1)] ?? focus, parentId, createdAt: now, states: {}, timers: {}, history: [], failingGuards: [] };
  const event = defaultBirthEvent(world, focus);
  let w = world;
  const moved: SendResult["moved"] = [];
  for (const m of machinesOn(world, focus)) {
    const evs = startEvents(world, m);
    const ev = event && evs.includes(event) ? event : evs[0];
    if (!ev) continue;
    const res = send(w, rowId, m.name, ev, { seed: 7 + n });
    if (!res.ok) continue;
    moved.push(...res.moved);
    w = res.world;
  }
  const root: TNode = { id: "n0", world: w, step: { kind: "birth", lines: linesFrom(world, w, moved) }, seq: 0 };
  return settle({ scenario, nodes: { n0: root }, head: "n0", focus, rowId, seq: 0, off: [], fit: 1, fitH: 0, slotH: {}, scrub: 0, t0: now });
}

// ---------- the trail ----------

const trails = new WeakMap<Record<string, TNode>, Map<string, TNode[]>>();
export function trailOf(tt: TT, head = tt.head): TNode[] {
  let byHead = trails.get(tt.nodes);
  if (!byHead) trails.set(tt.nodes, (byHead = new Map()));
  const hit = byHead.get(head);
  if (hit) return hit;
  const out: TNode[] = [];
  for (let n: TNode | undefined = tt.nodes[head]; n; n = n.parent ? tt.nodes[n.parent] : undefined) out.unshift(n);
  byHead.set(head, out);
  return out;
}

export const childrenOfNode = (tt: TT, id: string) =>
  Object.values(tt.nodes)
    .filter((n) => n.parent === id)
    .sort((a, b) => b.seq - a.seq);

/** The most recently made leaf under a node: where "switch back" lands. */
export function leafOf(tt: TT, id: string): TNode {
  let best = tt.nodes[id];
  const walk = (n: TNode) => {
    const kids = childrenOfNode(tt, n.id);
    if (!kids.length && n.seq > best.seq) best = n;
    kids.forEach(walk);
  };
  walk(tt.nodes[id]);
  return best;
}

export function depthBetween(tt: TT, from: string, to: string): number {
  let d = 0;
  for (let n: TNode | undefined = tt.nodes[to]; n && n.id !== from; n = n.parent ? tt.nodes[n.parent] : undefined) d++;
  return d;
}

/** Plans the columns and the centring for the current trail. Call after any change of head. */
export const settle = (tt: TT): TT => {
  const world = tt.nodes[tt.head].world;
  const slots = laneSlots(tt);
  const fitH = slots.reduce((h, sl) => h + sl.h, 0);
  const slotH = Object.fromEntries(slots.map((sl) => [sl.key, sl.h]));
  return { ...tt, fit: trailOf(tt).length, fitH, slotH, drag: undefined, pose: undefined, last: undefined, scrub: 0 };
};

// ---------- lanes ----------

export type Lane = { key: string; rowId: string; machine: string; row: Row; first: boolean };

/** The focus row's machines, then each descendant row's (oldest first), each under its parent. */
export function lanesOf(world: World, rowId: string): Lane[] {
  const out: Lane[] = [];
  const visit = (id: string, depth: number) => {
    const row = world.rows[id];
    if (!row || depth > 3) return;
    const ms = machinesOn(world, row.table).filter((m) => row.states[m.name]);
    ms.forEach((m, i) => out.push({ key: laneKey(id, m.name), rowId: id, machine: m.name, row, first: i === 0 }));
    Object.values(world.rows)
      .filter((r) => r.parentId === id)
      .sort((a, b) => a.createdAt - b.createdAt || a._id.localeCompare(b._id))
      .forEach((r) => visit(r._id, depth + 1));
  };
  visit(rowId, 0);
  return out;
}

export const SPACING = 26;
/** A live lane is as tall as the fan at its tip; a finished one is slim. */
export const laneHeight = (fan: number, final: boolean) => (final ? 66 : Math.max(92, fan * SPACING + 34));

export type Slot = { key: string; lanes: Lane[]; h: number; group: string };

/**
 * Packs lanes into rows the way a git graph reuses a column: a child whose
 * sibling (same parent, same machine) has already finished takes that
 * sibling's row, so ten builds in a row are one "version" row, not ten.
 */
export function laneSlots(tt: TT): Slot[] {
  const trail = trailOf(tt);
  const world = trail[trail.length - 1].world;
  const slotsOut: Slot[] = [];
  const finishedAt = new Map<string, number>();
  for (const l of lanesOf(world, tt.rowId)) {
    const m = manifest(world, l.machine);
    const kinds = trail.map((n) => n.world.rows[l.rowId]?.states[l.machine]?.kind);
    const start = Math.max(0, kinds.findIndex((k) => k !== undefined));
    const fin = kinds.findIndex((k) => !!k && !!stateOf(m, k)?.final);
    finishedAt.set(l.key, fin < 0 ? Infinity : fin);
    const group = l.rowId === tt.rowId ? l.key : `${l.row.parentId}:${l.machine}`;
    const free = l.rowId === tt.rowId ? undefined : slotsOut.find((sl) => sl.group === group && finishedAt.get(sl.lanes[sl.lanes.length - 1].key)! < start);
    if (free) free.lanes.push(l);
    else {
      const at = slotsOut.map((sl) => sl.group).lastIndexOf(group);
      const slot: Slot = { key: l.key, lanes: [l], h: 0, group };
      if (at >= 0) slotsOut.splice(at + 1, 0, slot);
      else slotsOut.push(slot);
    }
  }
  for (const sl of slotsOut) {
    const l = sl.lanes[sl.lanes.length - 1];
    const final = finishedAt.get(l.key)! < Infinity;
    sl.h = laneHeight(final ? 0 : targetsFor(tt, world, l.key).length, final);
  }
  return slotsOut;
}

/** How many stubs a machine's widest state fans out. */
export function fanMax(m: Manifest): number {
  let max = 1;
  for (const s of m.states) {
    const g = new Set(m.transitions.filter((t) => t.from === s.kind).map((t) => t.to ?? `loop-${t.event}`));
    max = Math.max(max, g.size);
  }
  return max;
}

// ---------- targets: the stubs at the tip ----------

export type Target = {
  /** A state kind, or `loop-EVENT` for a stay-put event. */
  key: string;
  to: string;
  loop: boolean;
  events: string[];
  tone: Tone;
  ok: boolean;
  by: string;
  reason?: string;
  guard?: string;
  /** For a timer: how long until it fires. */
  dueIn?: number;
  result?: { world: World; step: Step };
};

const rank: Record<Tone, number> = { ok: 0, timer: 1, guard: 2, order: 3, sender: 4 };
const cache = new WeakMap<World, Map<string, Target[]>>();

function orderReason(ev: string, to: string | null, from: string, winner: Transition): string {
  const why = winner.guards.length ? ` while ${winner.guards.join(" and ")} pass${winner.guards.length > 1 ? "" : "es"}` : " first";
  return to ? `${ev} goes to ${to}${why}` : `${ev} stays in ${from}${why}`;
}

/** Every stub a lane's tip has: one per destination, the best event for it, allowed or refused (and why). */
export function targetsFor(tt: TT, world0: World, lane: string): Target[] {
  const world = norm(world0, tt.off);
  let byWorld = cache.get(world0);
  if (!byWorld) cache.set(world0, (byWorld = new Map()));
  const ck = `${lane}|${tt.off.join(",")}`;
  const hit = byWorld.get(ck);
  if (hit) return hit;

  const [rowId, machine] = splitLane(lane);
  const row = world.rows[rowId];
  const m = manifest(world, machine);
  const k = row?.states[machine]?.kind;
  const out: Target[] = [];
  if (k && !stateOf(m, k)?.final) {
    const opts = new Map(inspect(world, rowId, machine).map((o) => [o.event, o]));
    const groups = new Map<string, Transition[]>();
    for (const t of arrowsFrom(m, k)) {
      const g = t.to ?? `loop-${t.event}`;
      groups.set(g, [...(groups.get(g) ?? []), t]);
    }
    for (const [g, ts] of groups) {
      const loop = g.startsWith("loop-");
      const to = loop ? k : g;
      const events = [...new Set(ts.map((t) => t.event))];
      const found: Target[] = [];
      for (const t of ts) {
        const ev = t.event;
        const by = senderOf(m, ev, k);
        const base = { key: g, to, loop, events, by };
        const opt = opts.get(ev)!;
        if (by === "timer") {
          const due = row.timers[machine]?.find((x) => x.event === ev)?.dueAt;
          if (due === undefined) {
            found.push({ ...base, tone: "timer", ok: false, reason: `${ev}'s timer isn't running` });
            continue;
          }
          const ms = Math.max(1, due - world.now);
          const adv = advanceLogged(world, ms, tt.off);
          const fired = adv.lines.some((l) => l.rowId === rowId && l.machine === machine && l.event === ev);
          if (fired) found.push({ ...base, tone: "timer", ok: true, dueIn: ms, result: { world: adv.world, step: { kind: "time", lines: adv.lines, ms, actor: lane, key: g } } });
          else found.push({ ...base, tone: "timer", ok: false, dueIn: ms, reason: `${ev} would fire but be refused` });
        } else if (isLinkEvent(world, m, ev)) found.push({ ...base, tone: "sender", ok: false, reason: `Only ${by} sends ${ev}` });
        else {
          const failing = t.guards.find((x) => row.failingGuards.includes(x));
          if (failing) found.push({ ...base, tone: "guard", ok: false, guard: failing, reason: m.guards[failing] ?? failing });
          else if (opt.transition !== t) found.push({ ...base, tone: "order", ok: false, reason: orderReason(ev, opt.to, k, opt.transition) });
          else {
            const res = send(world, rowId, machine, ev, { by, seed: 101 + Object.keys(world.rows).length });
            if (res.ok) {
              const after = norm(res.world, []);
              found.push({ ...base, tone: "ok", ok: true, result: { world: after, step: { kind: "move", lines: linesFrom(world, after, res.moved), actor: lane, key: g } } });
              break;
            }
            found.push({ ...base, tone: "guard", ok: false, reason: res.reason });
          }
        }
      }
      out.push(found.sort((a, b) => rank[a.tone] - rank[b.tone])[0]);
    }
  }
  out.sort((a, b) => rank[a.tone] - rank[b.tone]);
  byWorld.set(ck, out);
  return out;
}

// ---------- time ----------

/** Fires every timer due within `ms`, oldest first, keeping each step's lines. */
export function advanceLogged(world: World, ms: number, off: string[]): { world: World; lines: Line[] } {
  const target = world.now + ms;
  let cur: World = norm(world, off);
  const lines: Line[] = [];
  for (let i = 0; i < 100; i++) {
    const due = Object.values(cur.rows)
      .flatMap((r) => Object.entries(r.timers).flatMap(([machine, timers]) => timers.map((t) => ({ rowId: r._id, machine, ...t }))))
      .filter((t) => t.dueAt <= target)
      .sort((a, b) => a.dueAt - b.dueAt)[0];
    if (!due) break;
    const res = send(cur, due.rowId, due.machine, due.event, { by: "timer", at: due.dueAt, seed: 31 + i });
    if (res.ok) {
      lines.push(...linesFrom(cur, res.world, res.moved));
      // A row born by a link starts with random guard results; the switches decide instead.
      cur = norm(res.world, off);
    } else {
      const row = res.world.rows[due.rowId];
      res.world.rows[due.rowId] = { ...row, timers: { ...row.timers, [due.machine]: row.timers[due.machine].filter((t) => t.event !== due.event) } };
      cur = res.world;
    }
  }
  return { world: { ...cur, now: Math.max(cur.now, target) }, lines };
}

export type TimeScale = { anchors: [number, number][]; marks: { p: number; ms: number }[] };
const scales = new WeakMap<World, TimeScale>();

/** Each pending timer gets an even share of the ruler, so 20 seconds and 14 days both have room. */
export function timeScale(world: World): TimeScale {
  const hit = scales.get(world);
  if (hit) return hit;
  const dues = Object.values(world.rows)
    .flatMap((r) => Object.values(r.timers).flat())
    .map((t) => t.dueAt - world.now)
    .filter((d) => d > 0)
    .sort((a, b) => a - b);
  const distinct: number[] = [];
  for (const d of dues) if (!distinct.length || d > distinct[distinct.length - 1] * 1.02) distinct.push(d);
  const n = distinct.length;
  const anchors: [number, number][] = [[0, 0]];
  distinct.forEach((d, i) => anchors.push([(i + 1) / (n + 0.4), d]));
  anchors.push([1, n ? distinct[n - 1] * 1.3 : HOUR]);
  const scale = { anchors, marks: distinct.map((ms, i) => ({ p: anchors[i + 1][0], ms })) };
  scales.set(world, scale);
  return scale;
}

export function msAt(scale: TimeScale, p: number): number {
  const a = scale.anchors;
  for (let i = 1; i < a.length; i++)
    if (p <= a[i][0]) {
      const [p0, m0] = a[i - 1], [p1, m1] = a[i];
      return m0 + ((p - p0) / (p1 - p0 || 1)) * (m1 - m0);
    }
  return a[a.length - 1][1];
}

export function formatSpan(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (ms < HOUR) return `${Math.round(ms / MINUTE)}m`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)}h`;
  return `${Math.round(ms / DAY)}d`;
}

export function formatClock(ms: number): string {
  const s = Math.floor(ms / 1000);
  if (ms < HOUR) return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  if (ms < 2 * DAY) return `${Math.floor(ms / HOUR)}h ${String(Math.floor((ms % HOUR) / MINUTE)).padStart(2, "0")}m`;
  return `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / HOUR)}h`;
}

/**
 * For a stub only another machine can send ("Only payment sends ORDER_CANCELLED"):
 * the stubs on other lanes whose step would send it here. Aiming at the
 * refusal lights them up, so the way round is right there.
 */
export function causesOf(tt: TT, world: World, lane: string, key: string): { lane: string; key: string }[] {
  const t = targetsFor(tt, world, lane).find((x) => x.key === key);
  if (!t || t.tone !== "sender") return [];
  const [rowId, machine] = splitLane(lane);
  const root = tt.rowId;
  return lanesOf(world, root)
    .filter((l) => l.key !== lane)
    .flatMap((l) =>
      targetsFor(tt, world, l.key)
        .filter((o) => o.ok && o.result?.step.lines.some((ln) => ln.rowId === rowId && ln.machine === machine && t.events.includes(ln.event)))
        .map((o) => ({ lane: l.key, key: o.key })),
    );
}
