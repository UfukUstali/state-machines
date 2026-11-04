// A pretend backend: a world of rows, each holding its machines' states, run
// by the real manifests. `inspect` and `send` follow the library's rules
// closely enough for a prototype (guards are simulated per row, effects only
// fill in fake state data), and links (`sends`, `creates`) step the related
// rows, so a drop on one machine can move another. Everything is immutable:
// `send` returns a new World, which suits Dragology's state-in, SVG-out model.

import type { EntityType, HistoryEntry, Manifest, Option, Row, Scenario, StateValue, Transition, World } from "./types";

// ---------- small helpers ----------

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export function machinesOn(world: World | Scenario, table: string): Manifest[] {
  const scenario = "scenario" in world ? world.scenario : world;
  return scenario.manifests.filter((m) => m.table === table);
}

export function manifest(world: World | Scenario, name: string): Manifest {
  const scenario = "scenario" in world ? world.scenario : world;
  const found = scenario.manifests.find((m) => m.name === name);
  if (!found) throw new Error(`No machine named ${name}`);
  return found;
}

export function entityType(world: World | Scenario, table: string): EntityType | undefined {
  const scenario = "scenario" in world ? world.scenario : world;
  return scenario.entities.find((e) => e.table === table);
}

export function rowsOf(world: World, table: string): Row[] {
  return Object.values(world.rows)
    .filter((r) => r.table === table)
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function childrenOf(world: World, rowId: string, table?: string): Row[] {
  return Object.values(world.rows)
    .filter((r) => r.parentId === rowId && (!table || r.table === table))
    .sort((a, b) => a.createdAt - b.createdAt);
}

export function parentOf(world: World, row: Row): Row | undefined {
  return row.parentId ? world.rows[row.parentId] : undefined;
}

/** Tables with no parent: where an entity-first page starts. */
export function rootEntities(scenario: Scenario): EntityType[] {
  return scenario.entities.filter((e) => !e.parent);
}

export function stateOf(manifest: Manifest, kind: string) {
  return manifest.states.find((s) => s.kind === kind);
}

/** Who sends an event, for display: "owner", "server", "version", "timer". */
export function senderOf(m: Manifest, event: string, from?: string): string {
  if (from && from !== "start" && stateOf(m, from)?.timers.some((t) => t.event === event)) return "timer";
  return m.events.find((e) => e.type === event)?.from ?? "?";
}

/** True when an event's sender is another machine (it only arrives by a link). */
export function isLinkEvent(world: World | Scenario, m: Manifest, event: string): boolean {
  const scenario = "scenario" in world ? world.scenario : world;
  const from = m.events.find((e) => e.type === event)?.from;
  return !!from && scenario.manifests.some((other) => other.name === from);
}

// ---------- inspect ----------

/**
 * Every event the row's machine could take from its current state, one
 * Option per event, the way the library's `inspect` decides it: an event's
 * transitions are tried in order, the first whose guards pass wins, and if
 * none pass the first failing guard's message is the reason.
 */
export function inspect(world: World, rowId: string, machineName: string): Option[] {
  const row = world.rows[rowId];
  const m = manifest(world, machineName);
  const state = row.states[machineName];
  if (!state) return [];
  const byEvent = new Map<string, Transition[]>();
  for (const t of m.transitions) if (t.from === state.kind) byEvent.set(t.event, [...(byEvent.get(t.event) ?? []), t]);
  const options: Option[] = [];
  for (const [event, list] of byEvent) {
    const by = senderOf(m, event, state.kind);
    const fields = m.events.find((e) => e.type === event)?.fields ?? [];
    const dueAt = row.timers[machineName]?.find((t) => t.event === event)?.dueAt;
    const winner = list.find((t) => t.guards.every((g) => !row.failingGuards.includes(g)));
    if (winner) options.push({ machine: machineName, event, by, fields, to: winner.to, allowed: true, transition: winner, dueAt });
    else {
      const first = list[0];
      const guard = first.guards.find((g) => row.failingGuards.includes(g))!;
      options.push({ machine: machineName, event, by, fields, to: first.to, allowed: false, reason: m.guards[guard] ?? guard, transition: first, dueAt });
    }
  }
  return options;
}

/** Every transition out of a state, ignoring guards: the diagram's arrows. */
export function arrowsFrom(m: Manifest, kind: string): Transition[] {
  return m.transitions.filter((t) => t.from === kind);
}

// ---------- fake state data ----------

const MODELS = ["sonnet", "haiku", "opus"];
function fakeValue(field: string, now: number, rand: () => number): string | number {
  const name = field.replace(/\?$/, "");
  if (/At$|deadline|until|dueAt/i.test(name)) return now + Math.round(rand() * 48) * HOUR;
  if (/model/i.test(name)) return MODELS[Math.floor(rand() * MODELS.length)];
  if (/error/i.test(name)) return ["Timed out upstream", "Provider returned 500", "Invalid response"][Math.floor(rand() * 3)];
  if (/reason/i.test(name)) return ["Waiting on the customer", "Asked to by support", "Duplicate"][Math.floor(rand() * 3)];
  if (/refunded|amount|credits|count|attempt|retries|number/i.test(name)) return Math.ceil(rand() * 5);
  if (/prompt/i.test(name)) return ["make the cat jump higher", "add a boss level", "more stars"][Math.floor(rand() * 3)];
  return `${name}-${Math.floor(rand() * 900 + 100)}`;
}

function fakeData(m: Manifest, kind: string, now: number, rand: () => number, previous?: StateValue, payload?: Record<string, string | number>) {
  const data: Record<string, string | number> = {};
  for (const field of stateOf(m, kind)?.data ?? []) {
    const name = field.replace(/\?$/, "");
    if (payload && name in payload) data[name] = payload[name];
    else if (previous && name in previous.data) data[name] = previous.data[name];
    else if (!field.endsWith("?") || rand() < 0.5) data[name] = fakeValue(name, now, rand);
  }
  return data;
}

function timersFor(m: Manifest, kind: string, enteredAt: number, data: Record<string, string | number>) {
  return (stateOf(m, kind)?.timers ?? []).map((t) => ({
    event: t.event,
    dueAt: t.after !== undefined ? enteredAt + t.after : typeof data[t.at!] === "number" ? (data[t.at!] as number) : enteredAt + 24 * HOUR,
  }));
}

// ---------- send ----------

export type SendResult = { world: World; ok: boolean; reason?: string; moved: { rowId: string; machine: string; from: string; to: string }[] };

let idCounter = 0;
// Deterministic, so a page linking to a row made by a link survives a reload.
const newId = (table: string) => `${table}-n${(++idCounter).toString(36)}`;

function clone(world: World): World {
  return { ...world, rows: Object.fromEntries(Object.entries(world.rows).map(([id, r]) => [id, { ...r, states: { ...r.states }, timers: { ...r.timers }, history: [...r.history] }])) };
}

/**
 * Sends one event to one machine on one row. Runs its links: `creates`
 * makes child rows born by the rule's event, `sends` steps the related rows
 * (the same row for a sibling machine, else children, else the parent, else
 * rows sharing the parent). A refused `rollback` link refuses the whole step;
 * a refused `ignore` link is just recorded.
 */
export function send(world: World, rowId: string, machineName: string, event: string, opts: { by?: string; payload?: Record<string, string | number>; at?: number; seed?: number } = {}): SendResult {
  const next = clone(world);
  const rand = rng(opts.seed ?? Math.floor(Math.random() * 1e9));
  const moved: SendResult["moved"] = [];
  const at = opts.at ?? next.now;
  next.now = Math.max(next.now, at);
  const outcome = step(next, rowId, machineName, event, at, opts.by, opts.payload, rand, moved, 0);
  if (!outcome.ok) {
    // Record the refusal on the original world, as the library's history does.
    const refusedWorld = clone(world);
    const row = refusedWorld.rows[rowId];
    const kind = row.states[machineName]?.kind ?? "start";
    row.history.push({ at, machine: machineName, event, from: kind, to: kind, by: opts.by ?? senderOf(manifest(world, machineName), event, kind), refused: outcome.reason });
    return { world: refusedWorld, ok: false, reason: outcome.reason, moved: [] };
  }
  return { world: next, ok: true, moved };
}

function step(world: World, rowId: string, machineName: string, event: string, at: number, by: string | undefined, payload: Record<string, string | number> | undefined, rand: () => number, moved: SendResult["moved"], depth: number, via?: HistoryEntry["via"]): { ok: boolean; reason?: string } {
  if (depth > 4) return { ok: false, reason: "Links went more than 4 deep." };
  const row = world.rows[rowId];
  const m = manifest(world, machineName);
  const current = row.states[machineName];
  const fromKind = current?.kind ?? "start";
  if (current && stateOf(m, current.kind)?.final) return { ok: false, reason: `${current.kind} is final. Nothing more can happen.` };
  const list = m.transitions.filter((t) => t.from === fromKind && t.event === event);
  if (!list.length) return { ok: false, reason: `${machineName} can't take ${event} in ${fromKind}.` };
  const winner = list.find((t) => t.guards.every((g) => !row.failingGuards.includes(g)));
  if (!winner) {
    const guard = list[0].guards.find((g) => row.failingGuards.includes(g))!;
    return { ok: false, reason: m.guards[guard] ?? guard };
  }
  const toKind = winner.to ?? fromKind;
  const sender = by ?? senderOf(m, event, fromKind);
  if (winner.to !== null || !current) {
    const data = fakeData(m, toKind, at, rand, current, payload);
    row.states[machineName] = { kind: toKind, data };
    row.timers[machineName] = timersFor(m, toKind, at, data);
  } else {
    // Stays put: a repeating `after` timer restarts from its own firing.
    row.timers[machineName] = (row.timers[machineName] ?? []).map((t) => (t.event === event ? { ...t, dueAt: at + (stateOf(m, toKind)?.timers.find((x) => x.event === event)?.after ?? 0) } : t));
  }
  row.history.push({ at, machine: machineName, event, from: fromKind, to: toKind, by: sender, via });
  moved.push({ rowId, machine: machineName, from: fromKind, to: toKind });

  for (const rule of winner.creates) {
    const target = manifest(world, rule.machine);
    const childId = newId(target.table);
    const type = entityType(world, target.table);
    const siblings = childrenOf(world, rowId, target.table).length;
    world.rows[childId] = {
      _id: childId,
      table: target.table,
      name: type?.names[siblings % Math.max(1, type.names.length)] ?? `${target.table} ${siblings + 1}`,
      parentId: type?.parent === row.table ? rowId : undefined,
      createdAt: at,
      states: {},
      timers: {},
      history: [],
      failingGuards: pickFailing(world, target.table, rand),
    };
    for (const sibling of machinesOn(world, target.table)) {
      if (sibling.transitions.some((t) => t.from === "start" && t.event === rule.event)) step(world, childId, sibling.name, rule.event, at, machineName, undefined, rand, moved, depth + 1, { machine: machineName, rowId });
    }
  }
  for (const link of winner.sends) {
    const target = manifest(world, link.machine);
    for (const recipient of recipients(world, row, machineName, target)) {
      const res = step(world, recipient._id, target.name, link.event, at, machineName, undefined, rand, moved, depth + 1, { machine: machineName, rowId });
      if (!res.ok && link.onRefused === "rollback") return { ok: false, reason: `${target.name} refused ${link.event}: ${res.reason}` };
      if (target.name === machineName && res.ok) break; // a self-link (a waitlist offer) goes to the first that takes it
    }
  }
  return { ok: true };
}

function recipients(world: World, row: Row, senderMachine: string, target: Manifest): Row[] {
  if (target.table === row.table && target.name !== senderMachine) return [row];
  const kids = childrenOf(world, row._id, target.table);
  if (kids.length) return kids.filter((k) => k.states[target.name] && !stateOf(target, k.states[target.name].kind)?.final);
  const parent = parentOf(world, row);
  if (parent && parent.table === target.table) return [parent];
  if (target.table === row.table) return Object.values(world.rows).filter((r) => r._id !== row._id && r.table === row.table && r.parentId === row.parentId && r.states[target.name]);
  return [];
}

// Only guards on events a person or the server sends: a link's guards (is
// this its build?) are bookkeeping, and failing them at random would leave
// rows out of step with their children.
function pickFailing(world: World, table: string, rand: () => number): string[] {
  const guards = new Set(machinesOn(world, table).flatMap((m) => m.transitions.filter((t) => !isLinkEvent(world, m, t.event)).flatMap((t) => t.guards)));
  return [...guards].filter(() => rand() < 0.2);
}

/** Moves the clock on, firing any timers that come due, oldest first. */
export function advance(world: World, ms: number): World {
  let current = { ...world, now: world.now + ms };
  for (let i = 0; i < 200; i++) {
    const due = Object.values(current.rows)
      .flatMap((r) => Object.entries(r.timers).flatMap(([machine, timers]) => timers.map((t) => ({ row: r, machine, ...t }))))
      .filter((t) => t.dueAt <= current.now)
      .sort((a, b) => a.dueAt - b.dueAt)[0];
    if (!due) break;
    const res = send(current, due.row._id, due.machine, due.event, { by: "timer", at: due.dueAt });
    current = res.world;
    // A refused timer is spent.
    if (!res.ok) current.rows[due.row._id].timers[due.machine] = current.rows[due.row._id].timers[due.machine].filter((t) => t.event !== due.event);
  }
  return current;
}

// ---------- making a world ----------

/**
 * Builds a believable world: the root tables' rows are born, then a random
 * walk sends events (roles, server and timers, never link-only events, since
 * those arrive by links), so states, children and history all line up with
 * the rules. Deterministic for a scenario's seed.
 */
export function createWorld(scenario: Scenario): World {
  const rand = rng(scenario.seed);
  const start = Date.UTC(2026, 9, 20, 9, 0, 0);
  let world: World = { scenario, now: start, rows: {} };
  let n = 0;

  const birth = (table: string, parentId?: string) => {
    const type = entityType(scenario, table)!;
    const id = `${table}-${(n++).toString(36)}`;
    const index = Object.values(world.rows).filter((r) => r.table === table).length;
    world.rows[id] = {
      _id: id,
      table,
      name: type.names[index % type.names.length] + (index >= type.names.length ? ` ${Math.floor(index / type.names.length) + 1}` : ""),
      parentId,
      createdAt: world.now,
      states: {},
      timers: {},
      history: [],
      failingGuards: pickFailing(world, table, rand),
    };
    const machines = machinesOn(scenario, table);
    if (machines.length) {
      const starts = machines.map((m) => m.transitions.filter((t) => t.from === "start" && !isLinkEvent(scenario, m, t.event)).map((t) => t.event));
      const shared = starts[0]?.find((e) => starts.every((list) => list.includes(e)));
      for (const [i, m] of machines.entries()) {
        const event = shared ?? starts[i][0];
        if (!event) continue;
        const res = send(world, id, m.name, event, { seed: Math.floor(rand() * 1e9) });
        if (res.ok) world = res.world;
      }
    }
    return id;
  };

  // Tables nobody creates by a link: born directly, under a parent if they have one.
  const createdByLink = new Set(scenario.manifests.flatMap((m) => m.transitions.flatMap((t) => t.creates.map((c) => manifest(scenario, c.machine).table))));
  const order = [...scenario.entities].sort((a, b) => depthOf(scenario, a) - depthOf(scenario, b));
  for (const type of order) {
    if (createdByLink.has(type.table)) continue;
    if (!type.parent) for (let i = 0; i < (scenario.counts[type.table] ?? 4); i++) birth(type.table);
    else
      for (const parent of rowsOf(world, type.parent)) {
        const count = Math.floor(rand() * (scenario.counts[type.table] ?? 3)) + 1;
        for (let i = 0; i < count; i++) birth(type.table, parent._id);
      }
  }

  // The random walk. Each row gets its own budget of steps, so the world has
  // rows at every point of their lives, and moves into a final state are
  // picked less often, so not everything ends up deleted or cancelled.
  const budget = new Map<string, number>();
  const budgetOf = (id: string) => {
    if (!budget.has(id)) budget.set(id, 1 + Math.floor(rand() * 7));
    return budget.get(id)!;
  };
  const steps = Object.keys(world.rows).length * 6;
  for (let i = 0; i < steps; i++) {
    world = { ...world, now: world.now + Math.floor(rand() * 40 * MINUTE) };
    const live = Object.values(world.rows)
      .filter((r) => budgetOf(r._id) > 0)
      .flatMap((r) => Object.keys(r.states).map((machine) => ({ r, machine })))
      .filter(({ r, machine }) => !stateOf(manifest(scenario, machine), r.states[machine].kind)?.final);
    if (!live.length) break;
    const { r, machine } = live[Math.floor(rand() * live.length)];
    const m = manifest(scenario, machine);
    const options = inspect(world, r._id, machine).filter((o) => !isLinkEvent(scenario, m, o.event));
    budget.set(r._id, budgetOf(r._id) - 1);
    if (!options.length) continue;
    // Mostly allowed moves, sometimes a refusal, so histories show both.
    const pool = rand() < 0.9 ? options.filter((o) => o.allowed) : options;
    const weights = pool.map((o) => (o.to && stateOf(m, o.to)?.final ? 0.08 : 1));
    // Plus a weight for doing nothing this step, so a row whose only move is
    // into a final state (say, DELETE) usually stays where it is.
    let pickAt = rand() * (weights.reduce((a, b) => a + b, 0) + 0.6);
    const pick = pool.find((_, j) => (pickAt -= weights[j]) <= 0);
    if (!pick) continue;
    world = send(world, r._id, machine, pick.event, { by: pick.by, seed: Math.floor(rand() * 1e9), at: pick.by === "timer" && pick.dueAt ? Math.max(world.now, pick.dueAt) : world.now }).world;
  }
  // The walk's clock jumps minutes at a time, so short timers (a 20-second
  // watchdog) would all be overdue. Re-time them to fall due a little after
  // `now`, so the world has rows mid-flight with timers still running.
  for (const row of Object.values(world.rows))
    for (const [machine, timers] of Object.entries(row.timers))
      row.timers[machine] = timers.map((t) => (t.dueAt <= world.now ? { ...t, dueAt: world.now + Math.ceil(rand() * 15) * 1000 } : t));
  return world;
}

function depthOf(scenario: Scenario, type: EntityType): number {
  let depth = 0;
  let current: EntityType | undefined = type;
  while (current?.parent) {
    depth++;
    current = scenario.entities.find((e) => e.table === current!.parent);
  }
  return depth;
}

// ---------- counts, for overview pages ----------

/** How many rows sit in each state of a machine. */
export function countsByState(world: World, machineName: string): Record<string, number> {
  const m = manifest(world, machineName);
  const counts: Record<string, number> = Object.fromEntries(m.states.map((s) => [s.kind, 0]));
  for (const r of Object.values(world.rows)) {
    const s = r.states[machineName];
    if (s) counts[s.kind] = (counts[s.kind] ?? 0) + 1;
  }
  return counts;
}

/** Every row with any machine in a state the rules say is stuck-prone: a live state whose timer is overdue. */
export function overdue(world: World): { row: Row; machine: string; event: string; dueAt: number }[] {
  return Object.values(world.rows).flatMap((row) => Object.entries(row.timers).flatMap(([machine, timers]) => timers.filter((t) => t.dueAt < world.now).map((t) => ({ row, machine, ...t }))));
}

export function formatAgo(world: World, at: number): string {
  const ms = world.now - at;
  const abs = Math.abs(ms);
  const unit = abs < HOUR ? `${Math.max(1, Math.round(abs / MINUTE))}m` : abs < 48 * HOUR ? `${Math.round(abs / HOUR)}h` : `${Math.round(abs / (24 * HOUR))}d`;
  return ms >= 0 ? `${unit} ago` : `in ${unit}`;
}
