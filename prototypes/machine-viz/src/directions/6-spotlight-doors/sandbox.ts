// The sandbox's rules on top of the shared model (from 4-sandbox and 5c):
// which tables you can pick, births, guard switches, time, the tape's lines,
// the route finder, and `doorsFor`: one door per event a token could take
// right now, allowed or shut, and who sends it. Nothing here knows any
// scenario.
import type { HistoryEntry, Manifest, Row, Scenario, Transition, World } from "../../model/types";
import { arrowsFrom, entityType, inspect, isLinkEvent, machinesOn, manifest, send, senderOf, stateOf, type SendResult } from "../../model/world";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ---------- state ----------

export type Tone = "ok" | "guard" | "order" | "sender" | "timer";

export type Target = {
  /** A state kind, or `loop-EVENT` for a stay-put event. */
  key: string;
  loop: boolean;
  event?: string;
  tone: Tone;
  reason?: string;
  guard?: string;
  /** For an allowed target: the world after the step. */
  result?: { world: World; last: Last };
};

export type Line = { rowId: string; name: string; table: string; machine: string; event: string; by: string; from: string; to: string; linked: boolean };

export type Last =
  | { kind: "step"; lines: Line[] }
  | { kind: "refused"; name: string; machine: string; event?: string; reason: string; tone: Tone; guard?: string }
  | { kind: "time"; ms: number; lines: Line[] }
  | { kind: "none" };

/** What a token drag is aiming at, for the doors layer. Survives the drop; the page clears it. */
export type Hint = {
  tokenId: string;
  rowId: string;
  machine: string;
  from: string;
  /** `door-EVENT`, `state-KIND`, or nothing when the token is floating free. */
  aim?: string;
  event?: string;
  to?: string | null;
  tone?: Tone;
  reason?: string;
  guard?: string;
};

export type SB = {
  world: World;
  /** Guards switched off, as `machine.guard`. */
  off: string[];
  focus: string;
  /** Counter for the next born row's id, so a ghost token already has it. */
  nextId: number;
  /** 0..1 along the time track. Only non-zero mid-drag. */
  scrub: number;
  /** The token whose doors are open when nothing is being dragged. */
  sel?: string;
  /** Render override, in screen pixels: the token sits on a door, or on a state that refuses. */
  pose?: { tokenId: string; x: number; y: number };
  hint?: Hint;
  /** Mid-drag: the dragged token's doors as drop zones, carried by every candidate so each can find them. */
  zones?: { id: string; x: number; y: number; w: number; h: number }[];
  last?: Last;
  t0: number;
};

export const tokenId = (rowId: string, machine: string) => `tk-${rowId}-${machine}`;

// ---------- tables ----------

export function createdByLink(s: Scenario): Set<string> {
  return new Set(s.manifests.flatMap((m) => m.transitions.flatMap((t) => t.creates.map((c) => s.manifests.find((x) => x.name === c.machine)!.table))));
}

/** Tables you can spawn: they have machines, and aren't only born by a link. */
export function focusTables(s: Scenario): string[] {
  const linked = createdByLink(s);
  return s.entities.filter((e) => machinesOn(s, e.table).length && !linked.has(e.table)).map((e) => e.table);
}

/** The focus table, then its children (by parent or by `creates`), then a parent with machines. */
export function relatedTables(s: Scenario, table: string): string[] {
  const out = [table];
  const add = (t: string) => {
    if (!out.includes(t) && machinesOn(s, t).length) out.push(t);
  };
  const walk = (t: string, depth: number) => {
    if (depth > 2) return;
    const kids = [
      ...machinesOn(s, t).flatMap((m) => m.transitions.flatMap((tr) => tr.creates.map((c) => s.manifests.find((x) => x.name === c.machine)!.table))),
      ...s.entities.filter((e) => e.parent === t).map((e) => e.table),
    ];
    for (const k of kids) {
      add(k);
      walk(k, depth + 1);
    }
  };
  walk(table, 0);
  const parent = entityType(s, table)?.parent;
  if (parent) add(parent);
  return out;
}

// ---------- guards ----------

export function guardsOf(m: Manifest): string[] {
  return Object.keys(m.guards);
}

/** Every row's simulated guard results follow the switches. */
export function norm(world: World, off: string[]): World {
  const rows: Record<string, Row> = {};
  for (const [id, r] of Object.entries(world.rows)) {
    const failing = machinesOn(world, r.table).flatMap((m) => guardsOf(m).filter((g) => off.includes(`${m.name}.${g}`)));
    rows[id] = { ...r, failingGuards: [...new Set(failing)] };
  }
  return { ...world, rows };
}

// ---------- tape lines ----------

/** The history each step added, in the order the steps ran. */
export function linesFrom(before: World, after: World, moved: SendResult["moved"]): Line[] {
  const used = new Map<string, number>();
  const lines: Line[] = [];
  for (const mv of moved) {
    const row = after.rows[mv.rowId];
    const start = before.rows[mv.rowId]?.history.length ?? 0;
    const fresh = row.history.slice(start);
    const k = `${mv.rowId}:${mv.machine}`;
    const skip = used.get(k) ?? 0;
    const entry: HistoryEntry | undefined = fresh.filter((h) => h.machine === mv.machine && !h.refused)[skip];
    used.set(k, skip + 1);
    lines.push({ rowId: mv.rowId, name: row.name, table: row.table, machine: mv.machine, event: entry?.event ?? "?", by: entry?.by ?? "?", from: mv.from, to: mv.to, linked: !!entry?.via });
  }
  return lines;
}

// ---------- births ----------

export function startEvents(world: World | Scenario, m: Manifest): string[] {
  return [...new Set(m.transitions.filter((t) => t.from === "start" && !isLinkEvent(world, m, t.event)).map((t) => t.event))];
}

export function defaultBirthEvent(world: World | Scenario, table: string): string | undefined {
  const lists = machinesOn(world, table).map((m) => startEvents(world, m));
  return lists[0]?.find((e) => lists.every((l) => l.length === 0 || l.includes(e))) ?? lists.find((l) => l.length)?.[0];
}

function nameFor(world: World, table: string): string {
  const type = entityType(world, table);
  const n = Object.values(world.rows).filter((r) => r.table === table).length;
  const names = type?.names ?? [table];
  return names[n % names.length] + (n >= names.length ? ` ${Math.floor(n / names.length) + 1}` : "");
}

export const nextRowId = (sb: SB) => `${sb.focus}-s${sb.nextId}`;

/** Born by `event`: every machine on the table takes it (or its own first start event). */
export function birth(sb: SB, event: string): { ok: boolean; reason?: string; world: World; lines: Line[]; rowId: string } {
  const rowId = nextRowId(sb);
  const table = sb.focus;
  const parentType = entityType(sb.world, table)?.parent;
  const parentId = parentType ? Object.values(sb.world.rows).find((r) => r.table === parentType)?._id : undefined;
  const row: Row = { _id: rowId, table, name: nameFor(sb.world, table), parentId, createdAt: sb.world.now, states: {}, timers: {}, history: [], failingGuards: [] };
  const base = norm({ ...sb.world, rows: { ...sb.world.rows, [rowId]: row } }, sb.off);
  let w = base;
  const moved: SendResult["moved"] = [];
  for (const [i, m] of machinesOn(sb.world, table).entries()) {
    const evs = startEvents(sb.world, m);
    const ev = evs.includes(event) ? event : evs[0];
    if (!ev) continue;
    const res = send(w, rowId, m.name, ev);
    if (!res.ok) {
      if (i === 0) return { ok: false, reason: res.reason, world: sb.world, lines: [], rowId };
      continue;
    }
    moved.push(...res.moved);
    w = norm(res.world, sb.off);
  }
  return { ok: true, world: w, lines: linesFrom(base, w, moved), rowId };
}

// ---------- targets ----------

const cache = new WeakMap<World, Map<string, Target[]>>();
const rank: Record<Tone, number> = { ok: 0, guard: 1, order: 2, timer: 3, sender: 4 };

function orderReason(ev: string, to: string | null, from: string, winner: Transition): string {
  const why = winner.guards.length ? ` while ${winner.guards.join(" and ")} pass${winner.guards.length > 1 ? "" : "es"}` : " first";
  return to ? `${ev} lands in ${to}${why}` : `${ev} stays in ${from}${why}`;
}

/** Every place this token could be dropped, from its row's current state. */
export function targetsFor(sb: SB, rowId: string, machine: string): Target[] {
  const world = sb.world;
  let byWorld = cache.get(world);
  if (!byWorld) cache.set(world, (byWorld = new Map()));
  const key = `${rowId}:${machine}`;
  const hit = byWorld.get(key);
  if (hit) return hit;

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
      const found: Target[] = [];
      for (const t of ts) {
        const ev = t.event;
        const sender = senderOf(m, ev, k);
        const opt = opts.get(ev)!;
        if (sender === "timer") found.push({ key: g, loop, event: ev, tone: "timer", reason: `${ev} fires on its timer` });
        else if (isLinkEvent(world, m, ev)) found.push({ key: g, loop, event: ev, tone: "sender", reason: `Only ${sender} sends ${ev}` });
        else {
          const failing = t.guards.find((x) => row.failingGuards.includes(x));
          if (failing) found.push({ key: g, loop, event: ev, tone: "guard", guard: failing, reason: m.guards[failing] ?? failing });
          else if (opt.transition !== t) found.push({ key: g, loop, event: ev, tone: "order", reason: orderReason(ev, opt.to, k, opt.transition) });
          else {
            const res = send(world, rowId, machine, ev, { by: sender });
            if (res.ok) {
              const after = norm(res.world, sb.off);
              found.push({ key: g, loop, event: ev, tone: "ok", result: { world: after, last: { kind: "step", lines: linesFrom(world, after, res.moved) } } });
              break;
            }
            found.push({ key: g, loop, event: ev, tone: "guard", reason: res.reason });
          }
        }
      }
      out.push(found.sort((a, b) => rank[a.tone] - rank[b.tone])[0]);
    }
  }
  byWorld.set(key, out);
  return out;
}

/** Where a ghost token (an unborn row) could be dropped: its machine's first states. */
export function birthTargets(sb: SB, machine: string): Target[] {
  const m = manifest(sb.world, machine);
  const evs = startEvents(sb.world, m);
  const groups = new Map<string, Transition[]>();
  for (const t of m.transitions.filter((t) => t.from === "start" && evs.includes(t.event))) groups.set(t.to!, [...(groups.get(t.to!) ?? []), t]);
  const failing = machinesOn(sb.world, sb.focus).flatMap((x) => guardsOf(x).filter((g) => sb.off.includes(`${x.name}.${g}`)));
  const out: Target[] = [];
  for (const [g, ts] of groups) {
    const found: Target[] = [];
    for (const t of ts) {
      const bad = t.guards.find((x) => failing.includes(x));
      if (bad) {
        found.push({ key: g, loop: false, event: t.event, tone: "guard", guard: bad, reason: m.guards[bad] ?? bad });
        continue;
      }
      const res = birth(sb, t.event);
      const landed = res.world.rows[res.rowId]?.states[machine]?.kind;
      if (res.ok && landed === g) {
        found.push({ key: g, loop: false, event: t.event, tone: "ok", result: { world: res.world, last: { kind: "step", lines: res.lines } } });
        break;
      }
      const winner = m.transitions.find((x) => x.from === "start" && x.event === t.event && x.to === landed);
      found.push({ key: g, loop: false, event: t.event, tone: res.ok ? "order" : "guard", reason: res.ok && winner ? orderReason(t.event, landed!, "start", winner) : res.reason });
    }
    out.push(found.sort((a, b) => rank[a.tone] - rank[b.tone])[0]);
  }
  return out;
}

// ---------- time ----------

/** Fires every timer due within `ms`, oldest first, keeping each step's lines. */
export function advanceLogged(world: World, ms: number, off: string[]): { world: World; lines: Line[] } {
  const target = world.now + ms;
  let cur: World = world;
  const lines: Line[] = [];
  for (let i = 0; i < 100; i++) {
    const due = Object.values(cur.rows)
      .flatMap((r) => Object.entries(r.timers).flatMap(([machine, timers]) => timers.map((t) => ({ rowId: r._id, machine, ...t }))))
      .filter((t) => t.dueAt <= target)
      .sort((a, b) => a.dueAt - b.dueAt)[0];
    if (!due) break;
    const res = send(cur, due.rowId, due.machine, due.event, { by: "timer", at: due.dueAt });
    if (res.ok) {
      const after = norm(res.world, off);
      lines.push(...linesFrom(cur, after, res.moved));
      cur = after;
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
/**
 * The track is ordinal-ish: each pending timer gets an even share of the
 * track, linear in between, so a 20-second watchdog and a 14-day trial both
 * get room to drag through.
 */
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

/** How far through its wait a timer is: 0 when it was armed, 1 when due. */
export function timerProgress(world: World, row: Row, machine: string): { p: number; dueAt: number; event: string } | undefined {
  const t = row.timers[machine]?.slice().sort((a, b) => a.dueAt - b.dueAt)[0];
  if (!t) return;
  const m = manifest(world, machine);
  const def = stateOf(m, row.states[machine]?.kind ?? "")?.timers.find((x) => x.event === t.event);
  const entered = [...row.history].reverse().find((h) => h.machine === machine && !h.refused)?.at ?? row.createdAt;
  const start = def?.after !== undefined ? t.dueAt - def.after : entered;
  return { p: Math.max(0, Math.min(1, (world.now - start) / Math.max(1, t.dueAt - start))), dueAt: t.dueAt, event: t.event };
}

// ---------- show me a path ----------

/** Each step keeps the world it led to, so a replay can't drift (children get fresh ids). */
export type PathStep = { world: World; last: Last; tokenId?: string };

/**
 * Breadth-first over every move the sandbox allows (any token's allowed
 * drops, and letting the next timer fire), until `rowId`'s `machine` is in
 * `goal`. Crosses machines: a project reaches ready by its version's step.
 */
export function findPath(sb: SB, rowId: string, machine: string, goal: string): PathStep[] | undefined {
  const keyOf = (w: World) =>
    Object.values(w.rows)
      .sort((a, b) => a.createdAt - b.createdAt || a._id.localeCompare(b._id))
      .map((r) => r.table + ":" + Object.values(r.states).map((s) => s.kind).join(","))
      .join("|") + `#${w.rows[rowId]?.states[machine]?.kind}`;
  const seen = new Set([keyOf(sb.world)]);
  let frontier: { sb: SB; steps: PathStep[] }[] = [{ sb, steps: [] }];
  for (let depth = 0; depth < 7 && frontier.length; depth++) {
    const next: typeof frontier = [];
    for (const node of frontier) {
      const moves: { world: World; step: PathStep }[] = [];
      for (const r of Object.values(node.sb.world.rows))
        for (const mach of Object.keys(r.states))
          for (const t of targetsFor(node.sb, r._id, mach)) if (t.tone === "ok" && t.result) moves.push({ world: t.result.world, step: { ...t.result, tokenId: tokenId(r._id, mach) } });
      const dues = Object.values(node.sb.world.rows).flatMap((r) => Object.values(r.timers).flat().map((t) => t.dueAt - node.sb.world.now));
      if (dues.length) {
        const ms = Math.max(1, Math.min(...dues));
        const adv = advanceLogged(node.sb.world, ms, node.sb.off);
        moves.push({ world: adv.world, step: { world: adv.world, last: { kind: "time", ms, lines: adv.lines } } });
      }
      for (const mv of moves) {
        const k = keyOf(mv.world);
        if (seen.has(k)) continue;
        seen.add(k);
        const steps = [...node.steps, mv.step];
        if (mv.world.rows[rowId]?.states[machine]?.kind === goal) return steps;
        next.push({ sb: { ...node.sb, world: mv.world }, steps });
      }
      if (seen.size > 1500) return undefined;
    }
    frontier = next;
  }
  return undefined;
}


// ---------- doors ----------

export type SenderKind = "person" | "server" | "timer" | "link";

/** One event the token could take from where it is: a door out of its state. */
export type Door = {
  event: string;
  /** Where it leads; null keeps the token where it is (a self-loop). */
  to: string | null;
  tone: Tone;
  kind: SenderKind;
  /** The role, "server", "timer", or the machine that sends it. */
  by: string;
  reason?: string;
  /** The guard that shuts it, when one does. */
  guard?: string;
  dueAt?: number;
  /** The rule it would run (or, when shut, the first one tried). */
  transition: Transition;
  result?: { world: World; last: Last };
};

const doorCache = new WeakMap<World, Map<string, Door[]>>();

/** Every door out of a token's current state, one per event, in the manifest's event order. */
export function doorsFor(sb: SB, rowId: string, machine: string): Door[] {
  const world = sb.world;
  let byWorld = doorCache.get(world);
  if (!byWorld) doorCache.set(world, (byWorld = new Map()));
  const key = `${rowId}:${machine}:${sb.off.join(",")}`;
  const hit = byWorld.get(key);
  if (hit) return hit;
  const row = world.rows[rowId];
  const m = manifest(world, machine);
  const k = row?.states[machine]?.kind;
  const out: Door[] = [];
  if (k && !stateOf(m, k)?.final) {
    for (const o of inspect(world, rowId, machine)) {
      const ev = o.event;
      const by = senderOf(m, ev, k);
      const base = { event: ev, to: o.to, by, dueAt: o.dueAt, transition: o.transition };
      if (by === "timer") out.push({ ...base, tone: "timer", kind: "timer", reason: `${ev} fires on its own when the timer runs out` });
      else if (isLinkEvent(world, m, ev)) out.push({ ...base, tone: "sender", kind: "link", reason: `Only ${by} sends ${ev}` });
      else {
        const kind: SenderKind = by === "server" ? "server" : "person";
        if (!o.allowed) {
          const guard = o.transition.guards.find((g) => row.failingGuards.includes(g));
          out.push({ ...base, tone: "guard", kind, guard, reason: o.reason });
        } else {
          const res = send(world, rowId, machine, ev, { by });
          if (res.ok) {
            const after = norm(res.world, sb.off);
            out.push({ ...base, tone: "ok", kind, result: { world: after, last: { kind: "step", lines: linesFrom(world, after, res.moved) } } });
          } else out.push({ ...base, tone: "guard", kind, reason: res.reason });
        }
      }
    }
    const order = m.events.map((e) => e.type);
    out.sort((a, b) => order.indexOf(a.event) - order.indexOf(b.event));
  }
  byWorld.set(key, out);
  return out;
}

/** The doors elsewhere that would send this event in: a link's source transitions. */
export function linkSources(s: Scenario, machine: string, event: string): { machine: string; event: string }[] {
  return s.manifests.flatMap((m) =>
    m.transitions.filter((t) => t.sends.some((x) => x.machine === machine && x.event === event) || t.creates.some((x) => x.machine === machine && x.event === event)).map((t) => ({ machine: m.name, event: t.event })),
  );
}
