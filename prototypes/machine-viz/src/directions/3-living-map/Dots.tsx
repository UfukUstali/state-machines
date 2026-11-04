// The living part: every row is a dot inside the state it's in, drawn by
// Dragology. Dragging a dot offers exactly the states `inspect` allows (each
// candidate is the world after a real `send`, so rows moved by links move in
// the preview too); refused states say why. Any change of state (a send, a
// timer, a scrub through time, a re-layout) springs the dots to their new places.
//
// Dragology interpolates every prop between two renderings, and can only
// interpolate numbers, colours and paths. So nothing here switches className
// with state: focus, dimming and drop-target looks are all fills, strokes,
// sizes and opacities.

import { DraggableRenderer, translate, type Draggable } from "dragology";
import type { ReactElement } from "react";
import type { Option, Row, World } from "../../model/types";
import { inspect, isLinkEvent, manifest, send } from "../../model/world";
import type { Focus } from "./focus";
import { nodeKey, popPos, slotPos, type Layout, type NodeL } from "./layout";
import { dotId } from "./timeline";
import { MARGIN, type Zoom } from "./BaseMap";

export type Preview = { rowId: string; machine: string; event: string; from: string; to: string; by: string; fields: string[]; moved: string[]; seed: number };
export type DragInfo = { rowId: string; machine: string; from: string; options: Option[] };
export type MapState = { world: World; layout: Layout; focus: Focus | null; pulse: string[]; preview?: Preview; drag?: DragInfo };

const C = { ink: "#4c4a44", ink2: "#55524b", white: "#ffffff", accent: "#d4612a", link: "#6d7fbd", ok: "#3b8766", no: "#dcaaa2", noText: "#b5574b" };

const short = (s: string, n = 10) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    if ((line + " " + w).trim().length > width) {
      if (line) lines.push(line);
      line = w;
    } else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  return lines.slice(0, 3);
}

/** Rows in a state, the dragged and focused ones first so overflow never hides them. */
function ordered(rows: Row[], first: (string | undefined)[]) {
  const rank = (r: Row) => {
    const i = first.indexOf(r._id);
    return i < 0 ? 99 : i;
  };
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.createdAt - b.createdAt);
}

export type Placed = { id: string; row: Row; machine: string | null; kind?: string; x: number; y: number };
export type Overflow = { id: string; x: number; y: number; n: number };

/** Where every visible row sits on the map. Shared by the dot layer and the pulse layer. */
export function placeDots(state: Pick<MapState, "world" | "layout" | "focus" | "preview">): { dots: Placed[]; overflow: Overflow[] } {
  const { world, layout, focus, preview } = state;
  const first = [preview?.rowId, focus?.rowId, ...(focus ? [...focus.related] : [])];
  const dots: Placed[] = [];
  const overflow: Overflow[] = [];
  for (const region of layout.regions) {
    if (region.collapsed) continue;
    const rows = Object.values(world.rows).filter((r) => r.table === region.table);
    if (region.population) {
      const list = ordered(rows, first);
      const slots = region.population.slots;
      const shown = list.length > slots ? slots - 1 : list.length;
      list.slice(0, shown).forEach((r, i) => dots.push({ id: dotId(r._id, "row"), row: r, machine: null, ...popPos(region, i) }));
      if (list.length > slots) overflow.push({ id: `of-${region.table}`, n: list.length - shown, ...popPos(region, slots - 1) });
      continue;
    }
    for (const m of region.machines) {
      const byKind = new Map<string, Row[]>();
      for (const r of rows) {
        const s = r.states[m.name];
        if (s) byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), r]);
      }
      for (const [kind, list] of byKind) {
        const n = m.nodes[kind];
        if (!n) continue;
        const sorted = ordered(list, first);
        const shown = sorted.length > n.slots ? n.slots - 1 : sorted.length;
        sorted.slice(0, shown).forEach((r, i) => dots.push({ id: dotId(r._id, m.name), row: r, machine: m.name, kind, ...slotPos(n, i) }));
        if (sorted.length > n.slots) overflow.push({ id: `of-${m.name}-${kind}`, n: sorted.length - shown, ...slotPos(n, n.slots - 1) });
      }
    }
  }
  return { dots, overflow };
}

type Props = {
  state: MapState;
  zoom: Zoom;
  canDrag: boolean;
  onFocus: (rowId: string) => void;
  onDrop: (s: MapState) => void;
};

export function Dots({ state, zoom, canDrag, onFocus, onDrop }: Props) {
  const draggable: Draggable<MapState> = ({ state, d, isTracking }) => {
    const { world, layout, focus, preview, drag } = state;
    const showLabels = zoom === "near";
    const placed = zoom === "far" ? { dots: [], overflow: [] } : placeDots(state);

    const dragSpec = (s: MapState, r: Row, machine: string, kind: string) => {
      const options = inspect(s.world, r._id, machine);
      const info: DragInfo = { rowId: r._id, machine, from: kind, options };
      const stay: MapState = { ...s, preview: undefined, drag: info };
      const m = manifest(s.world, machine);
      const seed = Math.floor(Math.random() * 1e9);
      const candidates: MapState[] = [];
      for (const o of options) {
        if (!o.allowed || !o.to || o.to === kind || isLinkEvent(s.world, m, o.event)) continue;
        if (candidates.some((c) => c.preview?.to === o.to)) continue; // one drop per state; the first event wins
        const res = send(s.world, r._id, machine, o.event, { by: o.by, seed });
        if (!res.ok) continue;
        candidates.push({ ...s, world: res.world, drag: info, preview: { rowId: r._id, machine, event: o.event, from: kind, to: o.to, by: o.by, fields: o.fields, moved: res.moved.map((x) => dotId(x.rowId, x.machine)), seed } });
      }
      // A drop counts anywhere inside the state's box (its drag outline), not
      // just near the slot the row would take; outside every box, it stays.
      return d.closest([stay, ...candidates.map((c) => d.dropTarget(`t-${machine}-${c.preview!.to}`, c))]).withFloating();
    };

    const dots = placed.dots.map(({ id, row: r, machine, kind, x, y }) => {
      const isFocus = focus?.rowId === r._id;
      const isRelated = !!focus?.related.has(r._id);
      const dim = !!focus && !isFocus && !isRelated;
      const moving = !!preview?.moved.includes(id) && !(preview.rowId === r._id && preview.machine === machine);
      const final = machine && kind ? manifest(world, machine).states.find((s) => s.kind === kind)?.final : false;
      const canDragThis = canDrag && !!machine && !!kind && !final;
      return (
        <g
          id={id}
          transform={translate(x, y)}
          className="lm-dot"
          opacity={dim ? 0.3 : 1}
          onClick={() => onFocus(r._id)}
          dragologyZIndex={drag && drag.rowId === r._id && drag.machine === machine ? "/1" : false}
          dragologyOnDrag={canDragThis ? () => dragSpec(state, r, machine!, kind!) : undefined}
        >
          <circle r={9} fill="transparent" />
          <circle r={moving ? 8.5 : 4} fill="none" stroke={C.link} strokeWidth={1.6} opacity={moving ? 1 : 0} />
          <circle r={isFocus ? 5.4 : 4.3} fill={isFocus ? C.accent : isRelated ? C.white : C.ink} stroke={isRelated ? C.accent : C.white} strokeWidth={isRelated ? 2 : 1.4} />
          {showLabels && (
            <text transform={translate(8, 3.4)} fontSize={9.5} fill={isFocus ? C.accent : C.ink2} fontWeight={isFocus ? 650 : 400}>
              {short(r.name)}
            </text>
          )}
        </g>
      );
    });
    const overflow = placed.overflow.map((o) => (
      <text id={`${o.id}-${o.n}`} transform={translate(o.x - 3, o.y + 3.5)} className="lm-overflow">
        +{o.n}
      </text>
    ));

    // While dragging: allowed targets get an outline, refused ones say why,
    // and the arrow the drop would take lights up.
    const overlays: ReactElement[] = [];
    if (drag && !isTracking) {
      const m = manifest(world, drag.machine);
      const seen = new Set<string>();
      for (const o of drag.options) {
        if (!o.to || o.to === drag.from || seen.has(o.to)) continue;
        const n = layout.nodes.get(nodeKey(drag.machine, o.to));
        if (!n) continue;
        const link = isLinkEvent(world, m, o.event);
        const ok = o.allowed && !link;
        seen.add(o.to);
        overlays.push(target(n, ok, ok ? undefined : link ? `Only ${o.by} can move it here` : o.reason, preview?.to === o.to));
      }
      const mach = layout.machines.get(drag.machine);
      const e = preview && mach?.edges.find((x) => x.from === preview.from && x.to === preview.to);
      // Always present while dragging (just invisible when no drop is chosen):
      // Dragology only draws layers that exist in the drag's starting render.
      const anyEdge = mach?.edges.find((x) => x.from === drag.from) ?? mach?.edges[0];
      const hl = e || anyEdge;
      if (hl) overlays.push(<path id="hl-edge" d={hl.d} className="lm-edge-live" opacity={e ? 1 : 0} />);
    }

    return (
      <g transform={translate(MARGIN, MARGIN)}>
        <g>{overlays}</g>
        <g>{overflow}</g>
        <g>{dots}</g>
      </g>
    );
  };

  return <DraggableRenderer draggable={draggable} state={state} onDropState={onDrop} width={state.layout.w + MARGIN * 2} height={state.layout.h + MARGIN * 2} dragThreshold={3} />;
}

function target(n: NodeL, ok: boolean, why: string | undefined, chosen: boolean) {
  const lines = why ? wrap(why, 26) : [];
  return (
    <g id={`t-${n.machine}-${n.kind}`} transform={translate(n.x, n.y)} className="lm-target">
      <rect x={-3} y={-3} width={n.w + 6} height={n.h + 6} rx={11} fill={ok ? C.ok : C.white} fillOpacity={ok ? (chosen ? 0.12 : 0.05) : 0} stroke={ok ? C.ok : C.no} strokeWidth={chosen ? 2.2 : 1.4} />
      {lines.map((l, i) => (
        <text id={`why-${n.machine}-${n.kind}-${i}`} transform={translate(2, n.h + 15 + i * 12)} className="lm-why">
          {l}
        </text>
      ))}
    </g>
  );
}
