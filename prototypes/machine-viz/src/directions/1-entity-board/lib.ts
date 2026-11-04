// Helpers for the entity board: naming, which machines go on which axis,
// where a drag can land, and which state combinations can ever happen.
import { inspect, isLinkEvent, machinesOn, manifest, rowsOf, send, stateOf } from "../../model/world";
import type { Manifest, Option, Row, StateValue, World } from "../../model/types";

/** "BUILD_SUCCEEDED" -> "Build succeeded", "timedOut" -> "Timed out". */
export function human(s: string): string {
  const t = s.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
}
export const lower = (s: string) => human(s).toLowerCase();

export function trunc(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
}

export function wrap(s: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of s.split(/\s+/)) {
    if ((line + " " + word).trim().length > width && line) {
      lines.push(line);
      line = word;
    } else line = (line + " " + word).trim();
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * A table's machines laid out on a board. One machine: its states are the
 * columns. Two or more: the two with the most states make a matrix (the
 * larger across, as screens are wide), any others ride on the card.
 */
export type Axes = { across: Manifest; down?: Manifest; extra: Manifest[] };

export function pickAxes(ms: Manifest[], swap: boolean): Axes | null {
  if (!ms.length) return null;
  const sorted = [...ms].sort((a, b) => b.states.length - a.states.length);
  let [across, down] = sorted;
  if (swap && down) [across, down] = [down, across];
  return { across, down, extra: ms.filter((m) => m !== across && m !== down) };
}

/** Live states first in manifest order, then the final ones. */
export function orderedStates(m: Manifest) {
  return [...m.states.filter((s) => !s.final), ...m.states.filter((s) => s.final)];
}

export const SEP = "~";
export function cellOf(states: Record<string, StateValue>, axes: Axes): string {
  return `${states[axes.across.name]?.kind ?? ""}${SEP}${axes.down ? states[axes.down.name]?.kind ?? "" : ""}`;
}

export type Target = {
  cell: string;
  allowed: boolean;
  /** Allowed events that land here (one drop can mean more than one event). */
  options: Option[];
  /** Why not, for a refused or link-only target. */
  reason?: string;
};

/**
 * Where a card can be dropped. Each allowed event is dry-run with `send`, so
 * the drop target is where the row really ends up, links included (cancelling
 * an order's payment also cancels its fulfillment, so that drop lands on the
 * diagonal). Refused events become targets that explain themselves; events
 * only another machine sends do too, since a person can't send them.
 */
export function targetsFor(world: World, row: Row, axes: Axes): Target[] {
  const here = cellOf(row.states, axes);
  const byCell = new Map<string, Target>();
  const add = (cell: string, t: Omit<Target, "cell">) => {
    if (cell === here) return;
    const prev = byCell.get(cell);
    if (!prev) byCell.set(cell, { cell, ...t, options: [...t.options] });
    else if (t.allowed && !prev.allowed) byCell.set(cell, { cell, ...t, options: [...t.options] });
    else if (t.allowed && prev.allowed) prev.options.push(...t.options);
  };
  for (const m of [axes.across, axes.down].filter(Boolean) as Manifest[]) {
    if (!row.states[m.name]) continue;
    for (const o of inspect(world, row._id, m.name)) {
      if (o.to === null) continue;
      const moved = { ...row.states, [m.name]: { kind: o.to, data: {} } };
      if (isLinkEvent(world, m, o.event)) {
        add(cellOf(moved, axes), { allowed: false, options: [], reason: `Only its ${lower(o.by)} moves it here.` });
      } else if (!o.allowed) {
        add(cellOf(moved, axes), { allowed: false, options: [], reason: o.reason });
      } else {
        const res = send(world, row._id, m.name, o.event, { seed: 1 });
        if (!res.ok) add(cellOf(moved, axes), { allowed: false, options: [], reason: res.reason });
        else add(cellOf(res.world.rows[row._id].states, axes), { allowed: true, options: [o] });
      }
    }
  }
  return [...byCell.values()];
}

/**
 * Which cells of a matrix can ever hold a row: a breadth-first walk over
 * every machine on the table at once, from the combinations rows are in now,
 * with no guards failing. Cells never reached are drawn as nothing at all.
 */
export function reachableCells(world: World, table: string, axes: Axes): Set<string> {
  const ms = machinesOn(world, table);
  const rows = rowsOf(world, table);
  const out = new Set<string>();
  if (!rows.length) return out;
  const template = rows[0];
  const key = (s: Record<string, StateValue>) => ms.map((m) => s[m.name]?.kind ?? "-").join("|");
  const seen = new Map<string, Record<string, StateValue>>();
  const queue: Record<string, StateValue>[] = [];
  for (const r of rows) if (!seen.has(key(r.states))) (seen.set(key(r.states), r.states), queue.push(r.states));
  while (queue.length && seen.size < 400) {
    const states = queue.shift()!;
    const scratch: World = { ...world, rows: { ...world.rows, [template._id]: { ...template, states, timers: {}, history: [], failingGuards: [] } } };
    for (const m of ms) {
      if (!states[m.name] || stateOf(m, states[m.name].kind)?.final) continue;
      for (const o of inspect(scratch, template._id, m.name)) {
        if (!o.allowed || isLinkEvent(world, m, o.event)) continue;
        const res = send(scratch, template._id, m.name, o.event, { seed: 7 });
        if (!res.ok) continue;
        const next = res.world.rows[template._id].states;
        if (!seen.has(key(next))) (seen.set(key(next), next), queue.push(next));
      }
    }
  }
  for (const s of seen.values()) out.add(cellOf(s, axes));
  return out;
}

/** When the row entered its current state on a machine. */
export function enteredAt(row: Row, machine: string): number {
  const kind = row.states[machine]?.kind;
  for (let i = row.history.length - 1; i >= 0; i--) {
    const h = row.history[i];
    if (h.machine === machine && !h.refused && h.to === kind && h.from !== h.to) return h.at;
  }
  return row.createdAt;
}

/** The row's soonest pending timer across its machines, with how far along it is. */
export function nextTimer(world: World, row: Row, machines?: string[]) {
  let best: { machine: string; event: string; dueAt: number; progress: number } | null = null;
  for (const [machine, timers] of Object.entries(row.timers)) {
    if (machines && !machines.includes(machine)) continue;
    for (const t of timers) {
      if (best && t.dueAt >= best.dueAt) continue;
      // An `after` timer runs for a known span, so measure against that (a
      // restarted timer starts over); an `at` timer runs from when the state began.
      const after = manifest(world, machine).states.find((x) => x.kind === row.states[machine]?.kind)?.timers.find((x) => x.event === t.event)?.after;
      const start = Math.min(after !== undefined ? t.dueAt - after : enteredAt(row, machine), t.dueAt - 1);
      const progress = Math.max(0, Math.min(1, (world.now - start) / (t.dueAt - start)));
      best = { machine, event: t.event, dueAt: t.dueAt, progress };
    }
  }
  return best;
}

export function shortAgo(ms: number): string {
  const abs = Math.abs(ms);
  if (abs < 60_000) return `${Math.max(1, Math.round(abs / 1000))}s`;
  if (abs < 3_600_000) return `${Math.round(abs / 60_000)}m`;
  if (abs < 48 * 3_600_000) return `${Math.round(abs / 3_600_000)}h`;
  return `${Math.round(abs / 86_400_000)}d`;
}

/** The machine a table is best summarised by: the one with the most states. */
export function primaryMachine(world: World, table: string): Manifest | undefined {
  return [...machinesOn(world, table)].sort((a, b) => b.states.length - a.states.length)[0];
}

/** Rows whose machine states changed between two worlds, plus rows that were born. */
export function diffWorlds(before: World, after: World) {
  const moved: { rowId: string; machine: string; from: string; to: string }[] = [];
  for (const row of Object.values(after.rows)) {
    const old = before.rows[row._id];
    for (const [machine, s] of Object.entries(row.states)) {
      const was = old?.states[machine]?.kind ?? "start";
      if (was !== s.kind) moved.push({ rowId: row._id, machine, from: was, to: s.kind });
    }
  }
  // Causes before effects: a step that came in by a link goes after the rest.
  const byLink = (m: (typeof moved)[number]) => {
    const h = [...after.rows[m.rowId].history].reverse().find((x) => x.machine === m.machine && !x.refused);
    return h?.via ? 1 : 0;
  };
  return moved.sort((a, b) => byLink(a) - byLink(b));
}
