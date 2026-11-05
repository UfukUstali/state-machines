// One ELK layout per machine, cached for the session (from 4-sandbox). A node
// per state, an edge per (from, to) pair, and one self-loop edge per stay-put
// event. Edge labels still take room in the layout, so holding ⌥ (every label
// at full strength) reads cleanly; the spacing leaves air for doors.
import ELK from "elkjs/lib/elk.bundled.js";
import type { ElkNode, ElkExtendedEdge } from "elkjs/lib/elk-api";
import type { Manifest } from "../../model/types";

export type Pt = { x: number; y: number };
export type NodeBox = { kind: string; x: number; y: number; w: number; h: number; final: boolean; start: boolean };
export type EdgeGeom = {
  id: string;
  from: string;
  to: string;
  /** For a loop: the one stay-put event. Else every event on this pair. */
  events: string[];
  loop: boolean;
  points: Pt[];
  label?: { x: number; y: number; w: number; h: number };
};
export type Dir = "RIGHT" | "DOWN";
export type MachineLayout = { name: string; dir: Dir; w: number; h: number; nodes: Record<string, NodeBox>; edges: EdgeGeom[] };

export const NODE_H = 54;
export const START_W = 46;
export const START_H = 26;
const LABEL_H = 14;
export const labelWidth = (text: string) => Math.ceil(text.length * 5.9 + 10);
export const nodeWidth = (kind: string) => Math.max(112, Math.ceil(kind.length * 7.2 + 34));

const elk = new ELK();
const cache = new Map<string, Promise<MachineLayout>>();

/** Each machine is laid out both ways; the arranger picks whichever fits the screen. */
export function layoutMachine(m: Manifest, scenarioId: string, dir: Dir): Promise<MachineLayout> {
  const key = `spd:${scenarioId}:${m.name}:${dir}`;
  if (!cache.has(key)) cache.set(key, run(m, dir));
  return cache.get(key)!;
}

async function run(m: Manifest, dir: Dir): Promise<MachineLayout> {
  const hasStart = m.transitions.some((t) => t.from === "start");
  const children: ElkNode[] = [];
  if (hasStart) children.push({ id: "start", width: START_W, height: START_H });
  for (const s of m.states) children.push({ id: s.kind, width: nodeWidth(s.kind), height: NODE_H });

  // Group same-pair transitions into one edge; every loop event stays alone.
  const pairs = new Map<string, { from: string; to: string; events: string[]; loop: boolean }>();
  for (const t of m.transitions) {
    const to = t.to ?? t.from;
    const loop = t.to === null;
    const key = loop ? `${t.from}~${t.event}` : `${t.from}>${to}`;
    const entry = pairs.get(key) ?? { from: t.from, to, events: [], loop };
    if (!entry.events.includes(t.event)) entry.events.push(t.event);
    pairs.set(key, entry);
  }
  const edgeList = [...pairs.values()];
  const edges: ElkExtendedEdge[] = edgeList.map((e, i) => {
    const text = e.events.join(" · ");
    return { id: `e${i}`, sources: [e.from], targets: [e.to], labels: [{ id: `l${i}`, text, width: labelWidth(text), height: LABEL_H }] };
  });

  const graph: ElkNode = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": dir,
      "elk.edgeRouting": "ORTHOGONAL",
      "elk.layered.spacing.nodeNodeBetweenLayers": "46",
      "elk.spacing.nodeNode": "40",
      "elk.spacing.edgeNode": "16",
      "elk.spacing.edgeEdge": "10",
      "elk.spacing.edgeLabel": "3",
      "elk.layered.spacing.edgeNodeBetweenLayers": "14",
      "elk.edgeLabels.placement": "CENTER",
      "elk.layered.nodePlacement.strategy": "NETWORK_SIMPLEX",
      "elk.layered.crossingMinimization.semiInteractive": "false",
      "elk.padding": "[top=16,left=14,bottom=14,right=14]",
    },
    children,
    edges,
  };
  const out = await elk.layout(graph);
  const nodes: Record<string, NodeBox> = {};
  for (const c of out.children ?? []) {
    const state = m.states.find((s) => s.kind === c.id);
    nodes[c.id] = { kind: c.id, x: c.x ?? 0, y: c.y ?? 0, w: c.width ?? 0, h: c.height ?? 0, final: !!state?.final, start: c.id === "start" };
  }
  const geoms: EdgeGeom[] = ((out.edges ?? []) as ElkExtendedEdge[]).map((e, i) => {
    const sec = e.sections?.[0];
    const points = sec ? [sec.startPoint, ...(sec.bendPoints ?? []), sec.endPoint] : [];
    const l = e.labels?.[0];
    return {
      id: `${m.name}-e${i}`,
      from: edgeList[i].from,
      to: edgeList[i].to,
      events: edgeList[i].events,
      loop: edgeList[i].loop,
      points,
      label: l ? { x: l.x ?? 0, y: l.y ?? 0, w: l.width ?? 0, h: l.height ?? 0 } : undefined,
    };
  });
  return { name: m.name, dir, w: out.width ?? 0, h: out.height ?? 0, nodes, edges: geoms };
}

/** An orthogonal polyline with softly rounded corners. */
export function roundedPath(pts: Pt[], r = 8): string {
  if (pts.length < 2) return "";
  let d = `M${pts[0].x},${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1], c = pts[i], n = pts[i + 1];
    const d1 = Math.hypot(c.x - p.x, c.y - p.y), d2 = Math.hypot(n.x - c.x, n.y - c.y);
    const rr = Math.min(r, d1 / 2, d2 / 2);
    const a = { x: c.x + ((p.x - c.x) / d1) * rr, y: c.y + ((p.y - c.y) / d1) * rr };
    const b = { x: c.x + ((n.x - c.x) / d2) * rr, y: c.y + ((n.y - c.y) / d2) * rr };
    d += ` L${a.x},${a.y} Q${c.x},${c.y} ${b.x},${b.y}`;
  }
  const last = pts[pts.length - 1];
  return d + ` L${last.x},${last.y}`;
}

export function arrowHead(pts: Pt[], size = 6): string {
  if (pts.length < 2) return "";
  const a = pts[pts.length - 2], b = pts[pts.length - 1];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  const bx = b.x - ux * size, by = b.y - uy * size;
  return `M${b.x},${b.y} L${bx - uy * size * 0.55},${by + ux * size * 0.55} L${bx + uy * size * 0.55},${by - ux * size * 0.55} Z`;
}
