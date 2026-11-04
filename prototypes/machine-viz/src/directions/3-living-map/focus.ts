// What "focusing an entity" lights up: the row, its parents and children,
// every state it has been in, every arrow it took, and the links that moved it.

import type { Row, World } from "../../model/types";

export type Focus = {
  rowId: string;
  related: Set<string>; // ancestors and descendants, not the row itself
  tables: Set<string>;
  visited: Set<string>; // "machine:kind"
  current: Set<string>; // "machine:kind"
  edges: Set<string>; // "machine:from>to"
  links: Set<string>; // see linkKey
};

export function focusOf(world: World, rowId: string | null): Focus | null {
  const row = rowId ? world.rows[rowId] : undefined;
  if (!row) return null;
  const related = new Set<string>();
  for (let p = row.parentId ? world.rows[row.parentId] : undefined; p; p = p.parentId ? world.rows[p.parentId] : undefined) related.add(p._id);
  const down = (id: string) => {
    for (const r of Object.values(world.rows))
      if (r.parentId === id && !related.has(r._id)) {
        related.add(r._id);
        down(r._id);
      }
  };
  down(row._id);
  const tables = new Set([row.table, ...[...related].map((id) => world.rows[id].table)]);
  const visited = new Set<string>(), current = new Set<string>(), edges = new Set<string>(), links = new Set<string>();
  for (const h of row.history) {
    if (h.refused) continue;
    visited.add(`${h.machine}:${h.to}`);
    if (h.from !== h.to) edges.add(`${h.machine}:${h.from}>${h.to}`);
  }
  for (const [m, s] of Object.entries(row.states)) current.add(`${m}:${s.kind}`);
  // Links that moved this row or its family, and links this row sent.
  const family: Row[] = [row, ...[...related].map((id) => world.rows[id])];
  for (const r of family)
    for (const h of r.history)
      if (h.via && !h.refused && (r._id === row._id || h.via.rowId === row._id)) {
        // The sender's own step at the same moment says which state the link left from.
        const sent = world.rows[h.via.rowId]?.history.find((x) => x.at === h.at && x.machine === h.via!.machine && !x.refused);
        if (sent) links.add(linkKey({ fromMachine: h.via.machine, fromKind: sent.to, toMachine: h.machine, toKind: h.to }));
      }
  return { rowId: row._id, related, tables, visited, current, edges, links };
}

export const linkKey = (l: { fromMachine: string; fromKind: string; toMachine: string; toKind: string }) => `${l.fromMachine}:${l.fromKind}>${l.toMachine}:${l.toKind}`;
