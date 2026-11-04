// Replaying the past: the world as it stood at time t, rebuilt from every
// row's history. Only state kinds come back (histories don't keep state
// data), which is all the map draws.

import type { Row, World } from "../../model/types";

export function startOf(world: World): number {
  return Math.min(...Object.values(world.rows).map((r) => r.createdAt));
}

export function worldAt(world: World, t: number): World {
  if (t >= world.now) return world;
  const rows: Record<string, Row> = {};
  for (const r of Object.values(world.rows)) {
    if (r.createdAt > t) continue;
    const history = r.history.filter((h) => h.at <= t);
    const states: Row["states"] = {};
    for (const h of history) if (!h.refused) states[h.machine] = { kind: h.to, data: {} };
    rows[r._id] = { ...r, states, timers: {}, history };
  }
  return { ...world, now: t, rows };
}

/** Every time something happened, for the scrubber's ticks. */
export function stepTimes(world: World): number[] {
  return Object.values(world.rows)
    .flatMap((r) => r.history.filter((h) => !h.refused).map((h) => h.at))
    .sort((a, b) => a - b);
}

/** Which row/machine pairs changed state between two worlds. */
export function diffMoved(a: World, b: World): string[] {
  const out: string[] = [];
  for (const r of Object.values(b.rows))
    for (const [m, s] of Object.entries(r.states)) if (a.rows[r._id]?.states[m]?.kind !== s.kind) out.push(dotId(r._id, m));
  return out;
}

export const dotId = (rowId: string, machine: string) => `dot-${rowId}-${machine}`;

/** The next timer due anywhere, if any. */
export function nextDue(world: World): number | undefined {
  const all = Object.values(world.rows).flatMap((r) => Object.values(r.timers).flatMap((ts) => ts.map((t) => t.dueAt)));
  return all.length ? Math.min(...all) : undefined;
}

export function formatSpan(ms: number): string {
  const s = Math.round(Math.abs(ms) / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}
