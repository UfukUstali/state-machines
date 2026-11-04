// What a row's history says about one of its machines, in the shape the line
// draws: which stations it went through and when, which segments it took
// (and whether a link moved it), and the attempts that were refused.

import type { Manifest, Row, World } from "../../model/types";
import { manifest, stateOf } from "../../model/world";

export type Trace = {
  visited: Map<string, number>; // kind -> last time it arrived
  travelled: Map<string, { count: number; via?: { machine: string; rowId: string; at: number } }>; // "from>to"
  born?: { at: number; via?: { machine: string; rowId: string } };
  refusals: { from: string; to: string | null; event: string; reason: string; at: number }[];
  loops: Map<string, number>; // "kind:EVENT" -> times taken
  enteredAt?: number;
};

export function traceOf(m: Manifest, row: Row): Trace {
  const t: Trace = { visited: new Map(), travelled: new Map(), refusals: [], loops: new Map() };
  for (const h of row.history) {
    if (h.machine !== m.name) continue;
    if (h.refused) {
      const tr = m.transitions.find((x) => x.from === h.from && x.event === h.event);
      if (tr) t.refusals.push({ from: h.from, to: tr.to, event: h.event, reason: h.refused, at: h.at });
      continue;
    }
    if (h.from === "start") t.born = { at: h.at, via: h.via };
    else if (h.from === h.to) {
      const key = `${h.from}:${h.event}`;
      t.loops.set(key, (t.loops.get(key) ?? 0) + 1);
      continue;
    } else {
      const key = `${h.from}>${h.to}`;
      const prev = t.travelled.get(key);
      t.travelled.set(key, { count: (prev?.count ?? 0) + 1, via: h.via ? { ...h.via, at: h.at } : prev?.via });
    }
    t.visited.set(h.to, h.at);
    t.enteredAt = h.at;
  }
  return t;
}

export function short(ms: number): string {
  const a = Math.abs(ms);
  if (a < 60_000) return `${Math.max(1, Math.round(a / 1000))}s`;
  if (a < 3_600_000) return `${Math.round(a / 60_000)}m`;
  if (a < 48 * 3_600_000) return `${Math.round(a / 3_600_000)}h`;
  return `${Math.round(a / 86_400_000)}d`;
}

export const isFinal = (world: World, machine: string, kind: string) => !!stateOf(manifest(world, machine), kind)?.final;

export type Moved = { rowId: string; machine: string; from: string; to: string };

/** Every row/machine whose state changed between two worlds (for the clock). */
export function diff(before: World, after: World): Moved[] {
  const out: Moved[] = [];
  for (const r of Object.values(after.rows)) {
    const old = before.rows[r._id];
    for (const [machine, s] of Object.entries(r.states)) {
      const was = old?.states[machine]?.kind ?? "start";
      const lastStep = r.history.filter((h) => h.machine === machine && !h.refused).at(-1);
      const changed = was !== s.kind || (old && lastStep && !old.history.includes(lastStep));
      if (changed) out.push({ rowId: r._id, machine, from: was, to: s.kind });
    }
  }
  return out;
}

/** The soonest timer anywhere in the world. */
export function nextTimer(world: World) {
  let best: { rowId: string; machine: string; event: string; dueAt: number } | undefined;
  for (const r of Object.values(world.rows))
    for (const [machine, timers] of Object.entries(r.timers)) for (const t of timers) if (!best || t.dueAt < best.dueAt) best = { rowId: r._id, machine, ...t };
  return best;
}

/** One calm colour per machine, by its place in the scenario. */
const PALETTE = ["#2f7a6d", "#6656a8", "#b0742a", "#356aa6", "#a34f78", "#5d7f35", "#8a5a3c", "#3f8295", "#7d6b2f", "#5a6475"];
export function colourOf(world: World, machine: string) {
  const i = world.scenario.manifests.findIndex((m) => m.name === machine);
  return PALETTE[(i < 0 ? 0 : i) % PALETTE.length];
}

/**
 * The model names rows a link creates with Math.random, so a version's id
 * changes on every reload and a link to its page breaks. Re-key every row by
 * its place in the (seeded, so stable) creation order.
 */
export function stableIds(world: World): World {
  const ids = new Map(Object.keys(world.rows).map((id, i) => [id, `${world.rows[id].table}-${i.toString(36)}`]));
  const fix = (id: string) => ids.get(id) ?? id;
  const rows = Object.fromEntries(
    Object.values(world.rows).map((r) => [
      fix(r._id),
      { ...r, _id: fix(r._id), parentId: r.parentId && fix(r.parentId), history: r.history.map((h) => (h.via ? { ...h, via: { ...h.via, rowId: fix(h.via.rowId) } } : h)) },
    ]),
  );
  return { ...world, rows };
}
