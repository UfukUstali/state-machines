// The spotlight: how strongly each state and arrow is drawn, worked out from
// where the tokens are, what they've done, and what the pointer is over. The
// whole machine stays on the page as a faint ghost of its layout; full
// strength goes only to the token's state. Its next moves are doors (drawn
// elsewhere), so here their arrows are faint, unlabelled guides and the
// states they lead to brighten a little. Hover adds a second, temporary
// light: a state's ins and outs and the route to it, or one arrow, or the
// arrow behind a door. Pure functions of the sandbox state; nothing drawn.
import type { Manifest, Row, World } from "../../model/types";
import { machinesOn, manifest, stateOf } from "../../model/world";
import type { EdgeGeom } from "./layout";
import { birthTargets, doorsFor, type PathStep, type SB, type Tone } from "./sandbox";
import type { Geo, PanelGeo } from "./geo";

export type Hover =
  | { type: "state"; machine: string; kind: string }
  | { type: "edge"; machine: string; edge: string }
  | { type: "door"; id: string };

/** What a token drag is aiming at, for the map. */
export type Aim = { machine: string; tokenId: string; rowId: string; from: string; to?: string | null; event?: string; tone?: Tone; onState?: boolean };

export type NodeLook = {
  /** Group opacity: 1 lit, ~.55 a next move, ~.2 ghost, 0 hidden by fog. */
  o: number;
  /** Fog's half-step: the box shows as a faint silhouette with no name. */
  silhouette: boolean;
  current: boolean;
  /** A next move from the focal token, and how the best door there would go. */
  next?: Tone;
  /** Aimed by a drag or pointed at by a hovered door: how it would go. */
  aimed?: Tone;
  hovered: boolean;
  /** Its name sits high because a token is inside. */
  occupied: boolean;
};

export type EdgeRole = "plain" | "next" | "arrived" | "in" | "out" | "route" | "hovered";
export type EdgeLook = {
  o: number;
  role: EdgeRole;
  label: boolean;
  tone?: Tone;
  /** 0 none, 1 visited, 2 the step that brought the token here. */
  trail: 0 | 1 | 2;
};

export type PanelLook = { focal?: string; focalKind?: string; nodes: Record<string, NodeLook>; edges: Record<string, EdgeLook> };
export type Looks = Record<string, PanelLook>;

export const O = { lit: 1, next: 0.56, near: 0.34, visited: 0.3, ghost: 0.2, hidden: 0, silhouette: 0.1 };

const rank: Record<Tone, number> = { ok: 0, guard: 1, order: 2, timer: 3, sender: 4 };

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

const outs = (p: PanelGeo, kind: string) => p.layout.edges.filter((e) => e.from === kind);

/** Step numbers for arrows, by machine, and the states those steps pass through. */
export type Played = { edges: Record<string, Record<string, number>>; nodes: Record<string, Set<string>> };

/** Turns findPath's steps into arrows. A step can move several machines (a link, a timer); they share its number. */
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

export type LookInput = {
  sb: SB;
  /** The world being shown: mid-drag, the one the aimed drop would make; mid time-pull, the lever's. */
  view: World;
  geo: Geo;
  aim?: Aim;
  hoverState?: { machine: string; kind: string };
  hoverEdge?: { machine: string; edge: string };
  /** A hovered door: its arrow and destination light up. */
  hoverDoor?: { machine: string; from: string; to: string | null; event: string; tone: Tone };
  /** The steps other machines would take through a hovered open door. */
  linked?: { machine: string; from: string; to: string }[];
  fog: boolean;
  peek: boolean;
  played?: Played;
};

export function computeLooks({ sb, view, geo, aim, hoverState, hoverEdge, hoverDoor, linked, fog, peek, played }: LookInput): Looks {
  const out: Looks = {};
  const focusMachines = machinesOn(sb.world, sb.focus).map((m) => m.name);
  const hovering = !!(hoverState || hoverEdge || hoverDoor);
  for (const p of geo.panels) {
    // The dragged machine keeps its spotlight where the drag started; the others follow the preview.
    const dragged = aim?.machine === p.machine;
    const world = dragged ? sb.world : view;
    const row = dragged ? world.rows[aim!.rowId] : focalRow(world, sb.sel, p.machine);
    const ghostBirth = focusMachines.includes(p.machine) && !!p.layout.nodes.start;
    const focalKind = dragged ? aim!.from : (row?.states[p.machine]?.kind ?? (ghostBirth ? "start" : undefined));

    // The next moves, by where they lead (a state, or `loop-EVENT`), with the best door's tone.
    const next = new Map<string, Tone>();
    const put = (k: string, t: Tone) => next.set(k, next.has(k) && rank[next.get(k)!] <= rank[t] ? next.get(k)! : t);
    if (row && focalKind && focalKind !== "start") for (const d of doorsFor({ ...sb, world }, row._id, p.machine)) put(d.to ?? `loop-${d.event}`, d.tone);
    else if (focalKind === "start") for (const t of birthTargets(sb, p.machine)) put(t.key, t.tone);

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
    // A token posed on a refused state (mid-drag) needs the name out of its way too.
    if (dragged && aim?.to && aim.onState && aim.tone !== "ok") occupied.add(aim.to);

    const nextStates = new Set([...next.keys()].filter((k) => !k.startsWith("loop-")));
    const near = new Set<string>();
    for (const k of nextStates) for (const e of outs(p, k)) if (!e.loop && e.to !== focalKind && !nextStates.has(e.to)) near.add(e.to);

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

    const hovNode = hoverState?.machine === p.machine ? hoverState.kind : undefined;
    const hovEdge = hoverEdge?.machine === p.machine ? p.layout.edges.find((e) => e.id === hoverEdge.edge) : undefined;
    const door = hoverDoor?.machine === p.machine ? hoverDoor : undefined;
    const links = (linked ?? []).filter((l) => l.machine === p.machine);
    const routeStep = new Map(Object.entries(played?.edges[p.machine] ?? {}));
    const routeNodes = played?.nodes[p.machine] ?? new Set<string>();
    // While something is hovered, the token's own light steps back a little.
    const dim = hovering ? 0.6 : 1;

    const nodes: Record<string, NodeLook> = {};
    for (const n of Object.values(p.layout.nodes)) {
      if (n.start) continue;
      const k = n.kind;
      const t = next.get(k);
      let o: number = O.ghost;
      if (visited.has(k)) o = O.visited;
      if (near.has(k)) o = O.near;
      if (others.has(k)) o = Math.max(o, 0.62);
      if (t) o = Math.max(o, O.next * dim);
      if (k === focalKind) o = 1;
      if (hovNode && k === hovNode) o = 1;
      if (routeNodes.has(k)) o = Math.max(o, 0.9);
      if (hovNode && p.layout.edges.some((e) => !e.loop && ((e.from === hovNode && e.to === k) || (e.to === hovNode && e.from === k)))) o = Math.max(o, 0.85);
      if (hovEdge && (hovEdge.from === k || hovEdge.to === k)) o = 1;
      let aimed: Tone | undefined;
      if (door && door.to === k) aimed = door.tone;
      if (dragged && aim?.to === k) aimed = aim.tone;
      if (links.some((l) => l.to === k)) aimed = "ok";
      if (aimed) o = 1;
      let silhouette = false;
      if (fog && !seen.has(k)) {
        silhouette = near.has(k);
        o = silhouette ? O.silhouette : O.hidden;
      }
      if (peek) o = 1;
      nodes[k] = { o, silhouette: silhouette && !peek, current: k === focalKind, next: t, aimed, hovered: k === hovNode, occupied: occupied.has(k) };
    }

    const visible = (k: string) => k === "start" || !fog || peek || seen.has(k);
    const edges: Record<string, EdgeLook> = {};
    for (const e of p.layout.edges) {
      const key = e.loop ? `loop-${e.events[0]}` : e.to;
      const isNext = e.from === focalKind && next.has(key);
      const trail = trailOf.get(e.id) ?? 0;
      let role: EdgeRole = "plain";
      let o = 0.17;
      let label = false;
      if (trail) o = O.visited;
      if (near.has(e.to) && nextStates.has(e.from)) o = 0.24;
      if (others.has(e.from)) o = Math.max(o, 0.3);
      if (trail === 2) {
        role = "arrived";
        o = 0.85 * dim;
      }
      // A next move: a faint guide behind its door. The door carries the name.
      if (isNext) {
        role = "next";
        o = 0.5 * dim;
      }
      if (hovNode && (e.from === hovNode || e.to === hovNode)) {
        role = e.from === hovNode ? "out" : "in";
        o = 1;
        // The hovered token state's own ways out already have doors with their names.
        label = !(e.from === hovNode && hovNode === focalKind && isNext);
      }
      if (routeStep.has(e.id)) {
        role = "route";
        o = 1;
        label = false;
      }
      if (hovEdge === e) {
        role = "hovered";
        o = 1;
        label = true;
      }
      if (door && e.from === door.from && (door.to === null ? e.loop && e.events[0] === door.event : !e.loop && e.to === door.to)) {
        role = "hovered";
        o = 1;
      }
      if (links.some((l) => !e.loop && e.from === l.from && e.to === l.to)) {
        role = "hovered";
        o = 1;
      }
      if (!(visible(e.from) && visible(e.to))) o = 0;
      if (peek) {
        o = 1;
        label = true;
      }
      edges[e.id] = { o, role, label: label && o > 0, tone: isNext ? next.get(key) : undefined, trail: visible(e.from) && visible(e.to) ? trail : 0 };
    }
    out[p.machine] = { focal: row?._id, focalKind, nodes, edges };
  }
  return out;
}

/** The transitions an arrow stands for, in manifest order. */
export function transitionsOf(m: Manifest, e: EdgeGeom) {
  return m.transitions.filter((t) => t.from === e.from && (e.loop ? t.to === null && t.event === e.events[0] : t.to === e.to));
}
