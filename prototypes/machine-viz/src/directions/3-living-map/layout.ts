// The map's geometry. Each machine's state graph is laid out once by ELK
// (left to right) and cached; regions (one per entity type) are then packed
// by hand, synchronously, so collapsing a region re-packs instantly. Every
// coordinate in a Layout is absolute, so the base layer and the Dragology dot
// layer draw from the same numbers.

import ELK, { type ElkNode } from "elkjs/lib/elk.bundled.js";
import type { EntityType, Manifest, Scenario, World } from "../../model/types";
import { machinesOn, manifest } from "../../model/world";

export const NODE_W = 150;
export const NODE_HEAD = 24;
export const SLOT_COLS = 2;
export const SLOT_H = 16;
export const POP_COLS = 4;
export const POP_CELL_W = 66;
const REGION_PAD = 16;
const REGION_HEAD = 38;
const MACHINE_HEAD = 20;
const MACHINE_GAP = 14;
const COLLAPSED_W = 230;

export type NodeL = { machine: string; kind: string; x: number; y: number; w: number; h: number; final: boolean; timers: string[]; data: string[]; slots: number };
export type EdgeL = { id: string; machine: string; from: string; to: string; events: string[]; d: string; mid: { x: number; y: number } };
export type MachineL = { name: string; field: string; x: number; y: number; w: number; h: number; showLabel: boolean; nodes: Record<string, NodeL>; start?: { x: number; y: number }; edges: EdgeL[] };
export type RegionL = {
  table: string;
  type: EntityType;
  x: number;
  y: number;
  w: number;
  h: number;
  collapsed: boolean;
  machines: MachineL[];
  /** For a table with no machine: a plain grid of its rows. */
  population?: { x: number; y: number; cols: number; slots: number };
};
export type LinkL = { id: string; kind: "sends" | "creates"; fromMachine: string; fromKind: string; toMachine: string; toKind: string; events: string[]; d: string };
/** All the links from one machine to another, drawn as one quiet connector until you look closer. */
export type BundleL = { id: string; fromMachine: string; toMachine: string; links: LinkL[]; d: string; self: boolean };
export type Layout = { regions: RegionL[]; links: LinkL[]; bundles: BundleL[]; w: number; h: number; nodes: Map<string, NodeL>; machines: Map<string, MachineL>; regionOf: Map<string, RegionL> };

// ---------- raw ELK layouts, once per scenario ----------

type RawMachine = { w: number; h: number; nodes: Record<string, { x: number; y: number; h: number }>; start?: { x: number; y: number }; edges: { from: string; to: string; events: string[]; points: { x: number; y: number }[] }[] };
export type Raw = { machines: Record<string, RawMachine>; slots: Record<string, Record<string, number>>; popSlots: Record<string, number> };

const elk = new ELK();
const cache = new Map<string, Promise<Raw>>();

export const nodeKey = (machine: string, kind: string) => `${machine}:${kind}`;
const slotRows = (slots: number) => Math.ceil(slots / SLOT_COLS);
export const nodeHeight = (slots: number) => NODE_HEAD + slotRows(slots) * SLOT_H + 6;

/** Pairs of states joined by at least one transition, with every event that joins them. */
export function edgePairs(m: Manifest) {
  const pairs = new Map<string, { from: string; to: string; events: string[] }>();
  for (const t of m.transitions) {
    if (t.to === null || t.to === t.from) continue; // stays put: no arrow
    const k = `${t.from}>${t.to}`;
    const p = pairs.get(k) ?? { from: t.from, to: t.to, events: [] };
    if (!p.events.includes(t.event)) p.events.push(t.event);
    pairs.set(k, p);
  }
  return [...pairs.values()];
}

export function rawLayout(scenario: Scenario, slots: Raw["slots"], popSlots: Raw["popSlots"]): Promise<Raw> {
  const hit = cache.get(scenario.id);
  if (hit) return hit;
  const run = (async () => {
    const machines: Record<string, RawMachine> = {};
    await Promise.all(
      scenario.manifests.map(async (m) => {
        const pairs = edgePairs(m);
        const hasStart = pairs.some((p) => p.from === "start");
        const graph: ElkNode = {
          id: m.name,
          layoutOptions: {
            "elk.algorithm": "layered",
            "elk.direction": "RIGHT",
            "elk.edgeRouting": "SPLINES",
            "elk.layered.spacing.nodeNodeBetweenLayers": "46",
            "elk.spacing.nodeNode": "16",
            "elk.spacing.edgeNode": "12",
            "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
            "elk.padding": "[top=4,left=4,bottom=4,right=4]",
          },
          children: [
            ...(hasStart ? [{ id: `${m.name}::start`, width: 8, height: 8 }] : []),
            ...m.states.map((s) => ({ id: `${m.name}::${s.kind}`, width: NODE_W, height: nodeHeight(slots[m.name]?.[s.kind] ?? 2) })),
          ],
          edges: pairs.map((p, i) => ({ id: `${m.name}::e${i}`, sources: [`${m.name}::${p.from}`], targets: [`${m.name}::${p.to}`] })),
        };
        const out = await elk.layout(graph);
        const nodes: RawMachine["nodes"] = {};
        let start: RawMachine["start"];
        for (const c of out.children ?? []) {
          const kind = c.id.split("::")[1];
          if (kind === "start") start = { x: (c.x ?? 0) + 4, y: (c.y ?? 0) + 4 };
          else nodes[kind] = { x: c.x ?? 0, y: c.y ?? 0, h: c.height ?? 40 };
        }
        const edges = (out.edges ?? []).map((e, i) => {
          const s = e.sections?.[0];
          const points = s ? [s.startPoint, ...(s.bendPoints ?? []), s.endPoint] : [];
          return { ...pairs[i], points };
        });
        machines[m.name] = { w: out.width ?? 200, h: out.height ?? 80, nodes, start, edges };
      }),
    );
    return { machines, slots, popSlots };
  })();
  cache.set(scenario.id, run);
  return run;
}

// ---------- slot capacities from history ----------

/** The most rows each state ever held at once, so nodes are tall enough for a replay. */
export function capacities(world: World): { slots: Raw["slots"]; popSlots: Raw["popSlots"] } {
  const slots: Raw["slots"] = {};
  for (const m of world.scenario.manifests) {
    const steps = Object.values(world.rows)
      .flatMap((r) => r.history.filter((h) => h.machine === m.name && !h.refused).map((h) => ({ id: r._id, ...h })))
      .sort((a, b) => a.at - b.at);
    const where = new Map<string, string>();
    const counts: Record<string, number> = {};
    const max: Record<string, number> = {};
    for (const s of steps) {
      const prev = where.get(s.id);
      if (prev) counts[prev]--;
      where.set(s.id, s.to);
      counts[s.to] = (counts[s.to] ?? 0) + 1;
      max[s.to] = Math.max(max[s.to] ?? 0, counts[s.to]);
    }
    slots[m.name] = Object.fromEntries(m.states.map((s) => [s.kind, Math.min(6, Math.max(2, (max[s.kind] ?? 0) + (max[s.kind] ? 1 : 0)))]));
  }
  const popSlots: Raw["popSlots"] = {};
  for (const e of world.scenario.entities) {
    if (machinesOn(world, e.table).length) continue;
    const n = Object.values(world.rows).filter((r) => r.table === e.table).length;
    popSlots[e.table] = Math.max(POP_COLS, Math.ceil(n / POP_COLS) * POP_COLS);
  }
  return { slots, popSlots };
}

// ---------- composing the map ----------

function shiftPath(points: { x: number; y: number }[], dx: number, dy: number): string {
  const p = points.map((q) => ({ x: q.x + dx, y: q.y + dy }));
  if (p.length < 2) return "";
  // ELK's spline output is start + (c1, c2, end) triplets when it fits.
  if ((p.length - 1) % 3 === 0 && p.length > 2) {
    let d = `M${p[0].x},${p[0].y}`;
    for (let i = 1; i < p.length; i += 3) d += ` C${p[i].x},${p[i].y} ${p[i + 1].x},${p[i + 1].y} ${p[i + 2].x},${p[i + 2].y}`;
    return d;
  }
  if (p.length === 2) return `M${p[0].x},${p[0].y} L${p[1].x},${p[1].y}`;
  // Otherwise a smooth curve through the points (Catmull-Rom).
  let d = `M${p[0].x},${p[0].y}`;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[i - 1] ?? p[i], b = p[i], c = p[i + 1], e = p[i + 2] ?? c;
    d += ` C${b.x + (c.x - a.x) / 6},${b.y + (c.y - a.y) / 6} ${c.x - (e.x - b.x) / 6},${c.y - (e.y - b.y) / 6} ${c.x},${c.y}`;
  }
  return d;
}

function midOf(points: { x: number; y: number }[], dx: number, dy: number) {
  const q = points[Math.floor(points.length / 2)] ?? { x: 0, y: 0 };
  return { x: q.x + dx, y: q.y + dy };
}

function regionSize(scenario: Scenario, raw: Raw, type: EntityType, collapsed: boolean) {
  const ms = machinesOn(scenario, type.table);
  if (collapsed) return { w: COLLAPSED_W, h: REGION_HEAD + Math.max(1, ms.length) * 14 + 6 };
  if (!ms.length) {
    const slots = raw.popSlots[type.table] ?? POP_COLS;
    return { w: POP_COLS * POP_CELL_W + REGION_PAD * 2, h: REGION_HEAD + Math.ceil(slots / POP_COLS) * 18 + REGION_PAD };
  }
  const label = ms.length > 1;
  let w = 0, h = REGION_HEAD;
  for (const [i, m] of ms.entries()) {
    const r = raw.machines[m.name];
    w = Math.max(w, r.w);
    h += (label ? MACHINE_HEAD : 0) + r.h + (i < ms.length - 1 ? MACHINE_GAP : 0);
  }
  return { w: Math.max(w + REGION_PAD * 2, 220), h: h + REGION_PAD };
}

type Block = { table: string; w: number; h: number; place: (x: number, y: number) => { table: string; x: number; y: number }[] };

const TREE_GAP_X = 44;
const TREE_GAP_Y = 54;

export function compose(scenario: Scenario, raw: Raw, collapsed: Set<string>): Layout {
  const sizes = new Map(scenario.entities.map((e) => [e.table, regionSize(scenario, raw, e, collapsed.has(e.table))]));
  const kids = (table: string) => scenario.entities.filter((e) => e.parent === table && !e.system);

  // A parent's region sits above its children, which sit side by side.
  // A parent's region sits above its children. Children sit side by side,
  // wrapping onto a second row when a big family would get too wide.
  const block = (table: string): Block => {
    const own = sizes.get(table)!;
    const children = kids(table).map((e) => block(e.table));
    const limit = Math.max(own.w, ...children.map((c) => c.w)) * 1.35;
    const rows: { items: Block[]; w: number; h: number }[] = [];
    for (const c of children) {
      const row = rows[rows.length - 1];
      if (row && row.w + TREE_GAP_X + c.w <= limit) {
        row.items.push(c);
        row.w += TREE_GAP_X + c.w;
        row.h = Math.max(row.h, c.h);
      } else rows.push({ items: [c], w: c.w, h: c.h });
    }
    const childW = Math.max(0, ...rows.map((r) => r.w));
    const childH = rows.reduce((a, r) => a + r.h, 0) + Math.max(0, rows.length - 1) * TREE_GAP_Y;
    return {
      table,
      w: Math.max(own.w, childW),
      h: own.h + (children.length ? TREE_GAP_Y + childH : 0),
      place: (x, y) => {
        const out = [{ table, x, y }];
        let cy = y + own.h + TREE_GAP_Y;
        for (const row of rows) {
          let cx = x;
          for (const c of row.items) {
            out.push(...c.place(cx, cy));
            cx += c.w + TREE_GAP_X;
          }
          cy += row.h + TREE_GAP_Y;
        }
        return out;
      },
    };
  };

  const systems = scenario.entities.filter((e) => e.system).map((e) => block(e.table));
  const trees = scenario.entities.filter((e) => !e.parent && !e.system).map((e) => block(e.table));

  // Shelf-pack the trees, trying a few widths and keeping the one whose
  // overall shape is closest to a laptop screen.
  const pack = (maxW: number) => {
    const placed: { table: string; x: number; y: number }[] = [];
    let x = 0, y = 0, shelfH = 0, w = 0;
    const sysH = systems.length ? Math.max(...systems.map((s) => s.h)) + TREE_GAP_Y : 0;
    let sx = 0;
    for (const s of systems) {
      placed.push(...s.place(sx, 0));
      sx += s.w + TREE_GAP_X;
    }
    w = Math.max(0, sx - TREE_GAP_X);
    y = sysH;
    for (const t of trees) {
      if (x > 0 && x + t.w > maxW) {
        x = 0;
        y += shelfH + TREE_GAP_Y;
        shelfH = 0;
      }
      placed.push(...t.place(x, y));
      x += t.w + TREE_GAP_X;
      w = Math.max(w, x - TREE_GAP_X);
      shelfH = Math.max(shelfH, t.h);
    }
    return { placed, w, h: y + shelfH };
  };
  const total = trees.reduce((a, t) => a + t.w + TREE_GAP_X, 0);
  const widest = Math.max(0, ...trees.map((t) => t.w), ...systems.map((s) => s.w));
  let best = pack(total);
  for (let f = 0.25; f <= 1; f += 0.05) {
    const p = pack(Math.max(widest, total * f));
    if (Math.abs(Math.log(p.w / p.h / 1.7)) < Math.abs(Math.log(best.w / best.h / 1.7))) best = p;
  }

  const regions: RegionL[] = [];
  const nodes = new Map<string, NodeL>();
  const machines = new Map<string, MachineL>();
  const regionOf = new Map<string, RegionL>();
  for (const { table, x, y } of best.placed) {
    const type = scenario.entities.find((e) => e.table === table)!;
    const size = sizes.get(table)!;
    const isCollapsed = collapsed.has(table);
    const ms = machinesOn(scenario, table);
    const region: RegionL = { table, type, x, y, w: size.w, h: size.h, collapsed: isCollapsed, machines: [] };
    if (!ms.length && !isCollapsed) region.population = { x: x + REGION_PAD, y: y + REGION_HEAD, cols: POP_COLS, slots: raw.popSlots[table] ?? POP_COLS };
    let my = y + REGION_HEAD;
    for (const m of ms) {
      const r = raw.machines[m.name];
      const showLabel = ms.length > 1;
      const ox = x + REGION_PAD, oy = my + (showLabel ? MACHINE_HEAD : 0);
      const ml: MachineL = { name: m.name, field: m.field, x: ox, y: my, w: r.w, h: r.h + (showLabel ? MACHINE_HEAD : 0), showLabel, nodes: {}, edges: [] };
      if (!isCollapsed) {
        for (const s of m.states) {
          const n = r.nodes[s.kind];
          if (!n) continue;
          const node: NodeL = { machine: m.name, kind: s.kind, x: ox + n.x, y: oy + n.y, w: NODE_W, h: n.h, final: s.final, timers: s.timers.map((t) => t.event), data: s.data, slots: raw.slots[m.name]?.[s.kind] ?? 2 };
          ml.nodes[s.kind] = node;
          nodes.set(nodeKey(m.name, s.kind), node);
        }
        if (r.start) ml.start = { x: ox + r.start.x, y: oy + r.start.y };
        ml.edges = r.edges.map((e, i) => ({ id: `edge-${m.name}-${i}`, machine: m.name, from: e.from, to: e.to, events: e.events, d: shiftPath(e.points, ox, oy), mid: midOf(e.points, ox, oy) }));
        my = oy + r.h + MACHINE_GAP;
      }
      region.machines.push(ml);
      machines.set(m.name, ml);
    }
    regions.push(region);
    regionOf.set(table, region);
  }

  const links = linkConnectors(scenario, nodes, regionOf);
  const bundles = bundleLinks(scenario, links, machines, regionOf);
  return { regions, links, bundles, w: best.w, h: best.h, nodes, machines, regionOf };
}

// ---------- links between machines ----------

/** Where a transition leaves its machine: the state it lands in, or stays in. */
const landing = (t: { from: string; to: string | null }) => t.to ?? t.from;

function linkConnectors(scenario: Scenario, nodes: Map<string, NodeL>, regionOf: Map<string, RegionL>): LinkL[] {
  const found = new Map<string, LinkL>();
  const add = (kind: LinkL["kind"], fromMachine: string, fromKind: string, toMachine: string, toKind: string, event: string) => {
    const k = `${kind}-${fromMachine}-${fromKind}-${toMachine}-${toKind}`;
    const l = found.get(k) ?? { id: `link-${found.size}`, kind, fromMachine, fromKind, toMachine, toKind, events: [], d: "" };
    if (!l.events.includes(event)) l.events.push(event);
    found.set(k, l);
  };
  for (const m of scenario.manifests) {
    for (const t of m.transitions) {
      for (const s of t.sends) {
        const target = manifest(scenario, s.machine);
        const hit = target.transitions.find((x) => x.event === s.event && x.from !== "start");
        if (hit) add("sends", m.name, landing(t), target.name, landing(hit), s.event);
      }
      for (const c of t.creates) {
        const target = manifest(scenario, c.machine);
        const hit = target.transitions.find((x) => x.event === c.event && x.from === "start");
        if (hit) add("creates", m.name, landing(t), target.name, landing(hit), c.event);
      }
    }
  }
  const anchor = (machine: string, kind: string) => {
    const n = nodes.get(nodeKey(machine, kind));
    if (n) return { x: n.x, y: n.y, w: n.w, h: n.h };
    const table = scenario.manifests.find((m) => m.name === machine)!.table;
    const r = regionOf.get(table)!;
    return { x: r.x, y: r.y, w: r.w, h: 38 };
  };
  for (const l of found.values()) {
    const a = anchor(l.fromMachine, l.fromKind), b = anchor(l.toMachine, l.toKind);
    l.d = connector(a, b);
  }
  return [...found.values()];
}

type Box = { x: number; y: number; w: number; h: number };
function connector(a: Box, b: Box): string {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 }, bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const dx = bc.x - ac.x, dy = bc.y - ac.y;
  if (a === b || (Math.abs(dx) < 1 && Math.abs(dy) < 1)) {
    // A machine linking to itself on other rows: a loop over the top.
    const x = a.x + a.w * 0.7, y = a.y;
    return `M${x - 20},${y} C${x - 30},${y - 34} ${x + 30},${y - 34} ${x + 20},${y}`;
  }
  const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  // Stacked boxes (a parent above its children) join top to bottom, through
  // the middle of the stretch they share, so the line runs nearly straight.
  if (overlapX > 20 || (overlapY <= 0 && Math.abs(dy) > Math.abs(dx) * 0.6)) {
    const down = dy > 0;
    const mx = overlapX > 20 ? Math.max(a.x, b.x) + Math.max(130, Math.min(overlapX / 2, 220)) : undefined;
    const p = { x: mx ?? ac.x, y: down ? a.y + a.h : a.y }, q = { x: mx ?? bc.x, y: down ? b.y : b.y + b.h };
    const k = Math.max(30, Math.abs(q.y - p.y) * 0.45) * (down ? 1 : -1);
    return `M${p.x},${p.y} C${p.x},${p.y + k} ${q.x},${q.y - k} ${q.x},${q.y}`;
  }
  const right = dx > 0;
  const p = { x: right ? a.x + a.w : a.x, y: ac.y }, q = { x: right ? b.x : b.x + b.w, y: bc.y };
  const k = Math.max(30, Math.abs(q.x - p.x) * 0.45) * (right ? 1 : -1);
  return `M${p.x},${p.y} C${p.x + k},${p.y} ${q.x - k},${q.y} ${q.x},${q.y}`;
}

// ---------- dot slots ----------

/** Where the i-th row sits inside a state node. */
export function slotPos(n: NodeL, i: number) {
  const cellW = (n.w - 12) / SLOT_COLS;
  return { x: n.x + 6 + (i % SLOT_COLS) * cellW + 7, y: n.y + NODE_HEAD + Math.floor(i / SLOT_COLS) * SLOT_H + 7 };
}

export function popPos(r: RegionL, i: number) {
  const p = r.population!;
  return { x: p.x + (i % p.cols) * POP_CELL_W + 7, y: p.y + Math.floor(i / p.cols) * 18 + 7 };
}

// ---------- machine-to-machine bundles ----------

function bundleLinks(scenario: Scenario, links: LinkL[], machines: Map<string, MachineL>, regionOf: Map<string, RegionL>): BundleL[] {
  const groups = new Map<string, LinkL[]>();
  for (const l of links) groups.set(`${l.fromMachine}>${l.toMachine}`, [...(groups.get(`${l.fromMachine}>${l.toMachine}`) ?? []), l]);
  const box = (machine: string): Box => {
    const table = scenario.manifests.find((m) => m.name === machine)!.table;
    const r = regionOf.get(table)!;
    const m = machines.get(machine)!;
    return r.collapsed ? { x: r.x, y: r.y, w: r.w, h: r.h } : { x: m.x, y: m.y, w: m.w, h: m.h };
  };
  const out: BundleL[] = [];
  for (const [key, list] of groups) {
    const [from, to] = key.split(">");
    const a = box(from), b = box(to);
    const tableA = scenario.manifests.find((m) => m.name === from)!.table;
    const tableB = scenario.manifests.find((m) => m.name === to)!.table;
    let d: string;
    if (from === to) {
      // Rows of one machine nudging each other (a waitlist offer): a loop on its corner.
      const x = a.x + a.w - 10, y = a.y + 6;
      d = `M${x - 26},${y} C${x - 26},${y - 30} ${x + 18},${y - 30} ${x + 10},${y - 2}`;
    } else if (tableA === tableB) {
      // Two machines on the same row: a bracket down the region's right-hand side.
      const r = regionOf.get(tableA)!;
      const side = r.x + r.w - 8;
      const ay = a.y + Math.min(a.h / 2, 30), by = b.y + Math.min(b.h / 2, 30);
      const lane = side + 6 + (from < to ? 0 : 10);
      d = `M${side},${ay} C${lane + 26},${ay} ${lane + 26},${by} ${side + 2},${by}`;
    } else {
      // Between regions; two-way pairs sit side by side instead of on top of each other.
      // Region to region, so the line meets the card's edge rather than crossing its title.
      const ra = regionOf.get(tableA)!, rb = regionOf.get(tableB)!;
      const shift = from < to ? -12 : 12;
      d = connector({ x: ra.x + shift, y: ra.y, w: ra.w, h: ra.h }, { x: rb.x + shift, y: rb.y, w: rb.w, h: rb.h });
    }
    out.push({ id: `bundle-${out.length}`, fromMachine: from, toMachine: to, links: list, d, self: from === to });
  }
  return out;
}
