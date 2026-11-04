// The spotlight: how strongly each state and edge is drawn, worked out from
// where the tokens are, what they've done, and what the pointer is over.
// Everything far from the token is a ghost of the layout; full strength is
// kept for the token's state, its next moves and the edge it came in by.
// Hover adds a second, temporary light: a state's ins and outs and the route
// from the token to it. Pure functions of the sandbox state, nothing drawn.
import type { Manifest, Row, World } from "../../model/types";
import { machinesOn, manifest, stateOf } from "../../model/world";
import type { EdgeGeom } from "./layout";
import { birthTargets, targetsFor, type PathStep, type SB, type Target, type Tone } from "./sandbox";
import type { Geo, PanelGeo } from "./scene";

export type Hover = { machine: string; kind?: string; edge?: string };

/** What a drag is aiming at, echoed from Dragology's onDragState. */
export type Aim = { machine: string; from: string; tokenId: string; aim?: string; targets: Target[] };

export type NodeLook = {
  /** Group opacity: 1 lit, ~.4 near, ~.18 ghost, 0 hidden by fog. */
  o: number;
  /** Fog's half-step: the box shows as a faint silhouette with no name. */
  silhouette: boolean;
  current: boolean;
  /** A next move from the token, and how it would go. */
  next?: Tone;
  reason?: string;
  aimed: boolean;
  hovered: boolean;
  /** Its name sits high because a token is inside. */
  occupied: boolean;
};

export type EdgeRole = "plain" | "next" | "arrived" | "in" | "out" | "route" | "hovered";
export type EdgeLook = {
  o: number;
  role: EdgeRole;
  label: boolean;
  /** For a next move: its tone and sender, shown on the label. */
  tone?: Tone;
  /** The event a drop would send along this edge, whose sender the label names. */
  event?: string;
  sender?: boolean;
  /** 0 none, 1 visited, 2 the step that brought the token here. */
  trail: 0 | 1 | 2;
  aimed: boolean;
  /** Its step number on the hovered route. */
  step?: number;
};

export type PanelLook = { focal?: string; focalKind?: string; nodes: Record<string, NodeLook>; edges: Record<string, EdgeLook> };
export type Looks = Record<string, PanelLook>;

export const O = { lit: 1, near: 0.42, visited: 0.3, ghost: 0.2, hidden: 0, silhouette: 0.1 };

const edgeKey = (e: EdgeGeom) => (e.loop ? `loop-${e.events[0]}` : e.to);

/**
 * The row whose token a machine's spotlight follows: the selected row, else
 * one related to it (its child or parent), else the newest live row.
 */
export function focalRow(world: World, sel: string | undefined, machine: string): Row | undefined {
  const rows = Object.values(world.rows).filter((r) => r.states[machine]);
  if (!rows.length) return undefined;
  const selRow = sel ? Object.values(world.rows).find((r) => Object.keys(r.states).some((m) => sel === `tk-${r._id}-${m}`)) : undefined;
  const m = manifest(world, machine);
  const live = (r: Row) => (stateOf(m, r.states[machine].kind)?.final ? 0 : 1);
  const rel = (r: Row) => (selRow && r._id === selRow._id ? 3 : selRow && (r.parentId === selRow._id || selRow.parentId === r._id) ? 2 : 0);
  return rows.sort((a, b) => rel(b) - rel(a) || live(b) - live(a) || b.createdAt - a.createdAt)[0];
}

function outs(p: PanelGeo, kind: string) {
  return p.layout.edges.filter((e) => e.from === kind);
}

/** Shortest walk along the drawn arrows (guards ignored), as edge ids. */
export function route(p: PanelGeo, from: string, to: string): EdgeGeom[] | undefined {
  if (from === to) return [];
  const prev = new Map<string, EdgeGeom>();
  const seen = new Set([from]);
  let frontier = [from];
  while (frontier.length) {
    const next: string[] = [];
    for (const k of frontier)
      for (const e of outs(p, k)) {
        if (e.loop || seen.has(e.to)) continue;
        seen.add(e.to);
        prev.set(e.to, e);
        if (e.to === to) {
          const path: EdgeGeom[] = [];
          for (let at = to; at !== from; ) {
            const step = prev.get(at)!;
            path.unshift(step);
            at = step.from;
          }
          return path;
        }
        next.push(e.to);
      }
    frontier = next;
  }
  return undefined;
}

export type LookInput = {
  sb: SB;
  /** The world being shown: mid-drag, the one the aimed drop would make. */
  view: World;
  geo: Geo;
  aim?: Aim;
  hover?: Hover;
  fog: boolean;
  peek: boolean;
  /** The played route to the hovered state, from findPath, across every machine it touches. */
  played?: Played;
};

/** Step numbers for edges, by machine, and the states those steps pass through. */
export type Played = { edges: Record<string, Record<string, number>>; nodes: Record<string, Set<string>> };

/**
 * Turns findPath's steps into numbered edges. A step can move several
 * machines (a link, a timer); they share its number.
 */
export function playedRoute(geo: Geo, steps: PathStep[]): Played {
  const out: Played = { edges: {}, nodes: {} };
  steps.forEach((st, i) => {
    const lines = st.last.kind === "step" || st.last.kind === "time" ? st.last.lines : [];
    for (const l of lines) {
      const p = geo.panels.find((q) => q.machine === l.machine);
      if (!p) continue;
      const e = p.layout.edges.find((x) => x.from === l.from && (l.from === l.to ? x.loop && x.events[0] === l.event : !x.loop && x.to === l.to));
      if (!e) continue;
      (out.edges[l.machine] ??= {})[e.id] ??= i + 1;
      (out.nodes[l.machine] ??= new Set()).add(l.from).add(l.to);
    }
  });
  return out;
}

export function computeLooks({ sb, view, geo, aim, hover, fog, peek, played }: LookInput): Looks {
  const out: Looks = {};
  const focusMachines = machinesOn(sb.world, sb.focus).map((m) => m.name);
  for (const p of geo.panels) {
    // The dragged machine keeps its spotlight where the drag started; the others follow the preview.
    const dragged = aim?.machine === p.machine;
    const world = dragged ? sb.world : view;
    const row = dragged ? world.rows[aim!.tokenId.replace(/^tk-/, "").replace(new RegExp(`-${p.machine}$`), "")] : focalRow(world, sb.sel, p.machine);
    const ghostBirth = focusMachines.includes(p.machine) && !!p.layout.nodes.start;
    const focalKind = dragged ? aim!.from : row?.states[p.machine]?.kind ?? (ghostBirth ? "start" : undefined);

    let targets: Target[] = [];
    if (dragged) targets = aim!.targets;
    else if (row && focalKind) targets = targetsFor({ ...sb, world }, row._id, p.machine);
    else if (focalKind === "start") targets = birthTargets(sb, p.machine);
    const tmap = new Map(targets.map((t) => [t.key, t]));

    // History: the focal row's path through this machine.
    const steps = (row?.history ?? []).filter((h) => h.machine === p.machine && !h.refused);
    const last = steps[steps.length - 1];
    const trailOf = new Map<string, 1 | 2>();
    for (const h of steps) {
      const e = p.layout.edges.find((x) => x.from === h.from && (h.from === h.to ? x.loop && x.events[0] === h.event : x.to === h.to && !x.loop));
      if (e) trailOf.set(e.id, h === last && !dragged ? 2 : 1);
    }
    const visited = new Set(steps.flatMap((h) => [h.from, h.to]));

    const others = new Set(
      Object.values(world.rows)
        .filter((r) => r !== row && r.states[p.machine])
        .map((r) => r.states[p.machine].kind),
    );
    const occupied = new Set(Object.values(view.rows).flatMap((r) => (r.states[p.machine] ? [r.states[p.machine].kind] : [])));
    // A token posed on a refused target (mid-drag) needs the name out of its way too.
    if (dragged && aim?.aim) occupied.add(aim.aim);

    const next = new Set(targets.filter((t) => !t.loop).map((t) => t.key));
    const near = new Set<string>();
    for (const k of next) for (const e of outs(p, k)) if (!e.loop && e.to !== focalKind && !next.has(e.to)) near.add(e.to);

    // Fog: what playing has revealed so far (every row's path here, and one step past it).
    const seen = new Set<string>(["start"]);
    if (fog) {
      const rows = Object.values(world.rows).filter((r) => r.states[p.machine]);
      for (const r of rows) {
        seen.add(r.states[p.machine].kind);
        for (const h of r.history) if (h.machine === p.machine && !h.refused) seen.add(h.from).add(h.to);
      }
      if (focalKind) seen.add(focalKind);
      // A machine nobody can enter yet (a child with no rows) shows only its start dot.
      if (rows.length || ghostBirth) for (const k of [...seen]) for (const e of outs(p, k)) seen.add(e.to);
    }

    // Hover: a state's ins and outs and the route to it, or one edge.
    const hov = hover?.machine === p.machine ? hover : undefined;
    const hovNode = hov?.kind;
    // The route: as played (guards and links honoured) when there's a row to play; else along the arrows from start.
    let routeStep = new Map<string, number>();
    let routeNodes = new Set<string>();
    if (played) {
      routeStep = new Map(Object.entries(played.edges[p.machine] ?? {}));
      routeNodes = played.nodes[p.machine] ?? new Set();
    } else if (hovNode && !row) {
      const r = route(p, focalKind ?? "start", hovNode) ?? [];
      routeStep = new Map(r.map((e, i) => [e.id, i + 1]));
      routeNodes = new Set(r.flatMap((e) => [e.from, e.to]));
    }
    const hovEdge = hov?.edge ? p.layout.edges.find((e) => e.id === hov.edge) : undefined;
    // While something is hovered, the token's own light steps back a little.
    const dim = hover ? 0.5 : 1;

    const nodes: Record<string, NodeLook> = {};
    for (const n of Object.values(p.layout.nodes)) {
      if (n.start) continue;
      const k = n.kind;
      const t = tmap.get(k);
      let o: number = O.ghost;
      if (visited.has(k)) o = O.visited;
      if (near.has(k)) o = O.near;
      if (others.has(k)) o = Math.max(o, 0.62);
      if (t) o = dim;
      if (k === focalKind) o = 1;
      if (hovNode && k === hovNode) o = 1;
      if (routeNodes.has(k)) o = Math.max(o, 0.9);
      if (hovNode && p.layout.edges.some((e) => !e.loop && ((e.from === hovNode && e.to === k) || (e.to === hovNode && e.from === k)))) o = Math.max(o, 0.85);
      if (hovEdge && (hovEdge.from === k || hovEdge.to === k)) o = 1;
      let silhouette = false;
      if (fog && !seen.has(k)) {
        silhouette = near.has(k);
        o = silhouette ? O.silhouette : O.hidden;
      }
      if (peek) o = 1;
      nodes[k] = {
        o,
        silhouette: silhouette && !peek,
        current: k === focalKind,
        next: t?.tone,
        reason: t?.reason,
        aimed: !!aim && dragged && aim.aim === k,
        hovered: k === hovNode,
        occupied: occupied.has(k),
      };
    }

    const visible = (k: string) => k === "start" || !fog || peek || seen.has(k);
    const edges: Record<string, EdgeLook> = {};
    for (const e of p.layout.edges) {
      const key = edgeKey(e);
      const isNext = e.from === focalKind && tmap.has(key);
      const trail = trailOf.get(e.id) ?? 0;
      let role: EdgeRole = "plain";
      let o: number = O.ghost * 0.9;
      let label = false;
      if (trail) o = O.visited;
      if (near.has(e.to) && next.has(e.from)) o = 0.26;
      if (others.has(e.from)) o = Math.max(o, 0.3);
      if (trail === 2) {
        role = "arrived";
        o = 0.9 * dim;
        label = true;
      }
      if (isNext) {
        role = "next";
        o = dim;
        label = true;
      }
      if (hovNode && (e.from === hovNode || e.to === hovNode)) {
        role = e.from === hovNode ? "out" : "in";
        o = 1;
        label = true;
      }
      const step = routeStep.get(e.id);
      if (step) {
        role = "route";
        o = 1;
        label = true;
      }
      if (hovEdge === e) {
        role = "hovered";
        o = 1;
        label = true;
      }
      if (!(visible(e.from) && visible(e.to))) o = 0;
      if (peek) {
        o = Math.max(o, 1);
        label = true;
      }
      const t = isNext ? tmap.get(key) : undefined;
      edges[e.id] = {
        o,
        role,
        label: label && o > 0,
        tone: t?.tone,
        event: t?.event,
        sender: isNext,
        trail: visible(e.from) && visible(e.to) ? trail : 0,
        aimed: dragged && !!aim?.aim && isNext && aim.aim === key,
        step,
      };
    }
    out[p.machine] = { focal: row?._id, focalKind, nodes, edges };
  }
  return out;
}

/** The transitions an edge stands for, in manifest order. */
export function transitionsOf(m: Manifest, e: EdgeGeom) {
  return m.transitions.filter((t) => t.from === e.from && (e.loop ? t.to === null && t.event === e.events[0] : t.to === e.to));
}
