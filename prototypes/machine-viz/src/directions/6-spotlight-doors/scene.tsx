// The Dragology layer: only what moves. Tokens, the dotted thread from a
// parent token to its children, invisible drop zones over every state, and
// the time lever. Everything else (the spotlit map, doors, cards) is plain
// React SVG underneath, so hovering never makes Dragology re-track anything.
//
// A token's drop targets are its doors and the states they lead to. Each open
// door is a short corridor of candidates from the door toward its state, so
// the aim holds as you drag on through it; the states themselves are
// `dropTarget` zones (a pointer anywhere in the box). Two doors to one state
// stay two targets; the state's own zone takes the best of them.
import { inOrder, param, scale, translate, type Draggable, type DragSpec, type DragSpecBuilder } from "dragology";
import type { ReactElement } from "react";
import type { World } from "../../model/types";
import { machinesOn, manifest, stateOf } from "../../model/world";
import { C, MONO, nodeRect, panelOf, placeTokens, placedDoors, shortName, slotOf, toScreen, type Geo, type Placed } from "./geo";
import {
  advanceLogged, birthTargets, formatClock, formatSpan, msAt, nextRowId, startEvents, timeScale, timerProgress, tokenId,
  type Hint, type SB, type Tone,
} from "./sandbox";

export function arc(p: number, r = 5.5): string {
  if (p <= 0.001) return `M0,${-r}`;
  if (p >= 0.999) return `M0,${-r} A${r},${r} 0 1 1 0,${r} A${r},${r} 0 1 1 0,${-r}`;
  const a = p * Math.PI * 2;
  return `M0,${-r} A${r},${r} 0 ${p > 0.5 ? 1 : 0} 1 ${r * Math.sin(a)},${-r * Math.cos(a)}`;
}

const viewCache = new WeakMap<World, Map<number, World>>();
/** The world as it would be at the time lever's position. */
export function viewOf(sb: SB): World {
  if (sb.scrub <= 0) return sb.world;
  const ms = Math.round(msAt(timeScale(sb.world), sb.scrub));
  let m = viewCache.get(sb.world);
  if (!m) viewCache.set(sb.world, (m = new Map()));
  if (!m.has(ms)) {
    if (m.size > 400) m.clear();
    m.set(ms, advanceLogged(sb.world, ms, sb.off).world);
  }
  return m.get(ms)!;
}

export const zoneId = (machine: string, kind: string) => `zn-${machine}-${kind}`;

const clean = (sb: SB): SB => ({ ...sb, pose: undefined, hint: undefined, last: undefined, zones: undefined });
export const doorZoneId = (tid: string, event: string) => `dz-${tid}-${event}`;
const rank: Record<Tone, number> = { ok: 0, guard: 1, order: 2, sender: 3, timer: 4 };

function tokenSpec(d: DragSpecBuilder<SB>, sb: SB, geo: Geo, tid: string, machine: string, rowId: string, from: string, ghost: boolean) {
  const doors = ghost ? [] : placedDoors(geo, sb, rowId, machine);
  const base: SB = { ...clean(sb), zones: doors.map((d) => ({ id: doorZoneId(tid, d.event), x: d.x - d.w / 2 - 3, y: d.y - 16, w: d.w + 6, h: 32 })) };
  const name = sb.world.rows[rowId]?.name ?? "new";
  const hint = (h: Partial<Hint>): Hint => ({ tokenId: tid, rowId, machine, from, ...h });
  const p = panelOf(geo, machine)!;
  const sel = ghost ? sb.sel : tid;
  const specs: (SB | DragSpec<SB>)[] = [];
  const refusedAt = (h: Hint, pose: { x: number; y: number } | undefined, event: string, reason: string | undefined, tone: Tone, guard?: string): SB => ({
    ...base,
    sel,
    hint: h,
    pose: pose && { tokenId: tid, ...pose },
    last: { kind: "refused", name, machine, event, reason: reason ?? "", tone, guard },
  });

  if (ghost) {
    // Tomorrow's row: its first states, each a zone.
    for (const t of birthTargets(sb, machine)) {
      const slot = slotOf(geo, p, t.key);
      if (!slot) continue;
      const h = hint({ aim: `state-${t.key}`, event: t.event, to: t.key, tone: t.tone, reason: t.reason, guard: t.guard });
      specs.push(
        d.dropTarget(
          zoneId(machine, t.key),
          t.tone === "ok" && t.result
            ? { ...base, world: t.result.world, last: t.result.last, sel: tid, nextId: sb.nextId + 1, hint: h }
            : refusedAt(h, slot, t.event ?? "", t.reason, t.tone, t.guard),
        ),
      );
    }
  } else {
    const at = placeTokens(base, sb.world, geo).get(tid);
    const tw = at?.w ?? 60;
    for (const door of doors) {
      const h = hint({ aim: `door-${door.event}`, event: door.event, to: door.to, tone: door.tone, reason: door.reason, guard: door.guard });
      const ok = door.tone === "ok" && door.result;
      const make = (pose: { x: number; y: number }): SB =>
        ok ? { ...base, world: door.result!.world, last: door.result!.last, sel: tid, hint: h, pose: { tokenId: tid, ...pose } } : refusedAt(h, pose, door.event, door.reason, door.tone, door.guard);
      // Through the door: the token lands just past it, on the far side, so the door stays readable.
      const dx = door.x - (at?.x ?? door.x), dy = door.y - (at?.y ?? door.y);
      const len = Math.hypot(dx, dy) || 1;
      const ux = dx / len, uy = dy / len;
      const reach = Math.min(Math.abs(ux) > 1e-3 ? (door.w / 2 + tw / 2 + 6) / Math.abs(ux) : Infinity, Math.abs(uy) > 1e-3 ? (13 + 11 + 6) / Math.abs(uy) : Infinity);
      const past = { x: door.x + ux * reach, y: door.y + uy * reach };
      // The pointer over the door aims it (a zone, so a neighbouring door
      // can't steal the aim on the way); so does anywhere just past it.
      specs.push(d.dropTarget(doorZoneId(tid, door.event), make(past)), make(past));
      // An open door keeps its aim all the way along to its state.
      if (ok && door.dest) for (const f of [0.35, 0.65]) specs.push(make({ x: past.x + (door.dest.x - past.x) * f, y: past.y + (door.dest.y - past.y) * f }));
    }
    // Dropping on a state a door leads to works too: the best door there wins.
    for (const kind of new Set(doors.map((x) => x.to).filter((x): x is string => !!x))) {
      const best = doors.filter((x) => x.to === kind).sort((a, b) => rank[a.tone] - rank[b.tone])[0];
      const slot = slotOf(geo, p, kind);
      if (!slot) continue;
      const h = hint({ aim: `state-${kind}`, event: best.event, to: kind, tone: best.tone, reason: best.reason, guard: best.guard });
      specs.push(
        d.dropTarget(
          zoneId(machine, kind),
          best.tone === "ok" && best.result ? { ...base, world: best.result.world, last: best.result.last, sel: tid, hint: h } : refusedAt(h, slot, best.event, best.reason, best.tone, best.guard),
        ),
      );
    }
  }
  const home: SB = { ...base, sel, hint: hint({}), last: { kind: "none" } };
  return d
    .closest(specs)
    .whenFar(home, { gap: 32 })
    .withFloating()
    .changeResult((r) => ({
      dropTransition: r.dropState.last?.kind === "step" ? { easing: "cubic-out", duration: 320 } : { easing: "elastic-out", duration: 820 },
    }))
    // The pose goes (so the token travels on from the door, or springs home);
    // `hint` and `last` stay for the page, which clears them.
    .onDrop((s) => ({ ...s, pose: undefined, zones: undefined }));
}

function timeSpec(d: DragSpecBuilder<SB>, sb: SB) {
  const base = clean(sb);
  const scaleNow = timeScale(sb.world);
  return d
    .vary({ ...base, scrub: 0.02 }, param("scrub"), { constraint: (s: SB) => inOrder([0, s.scrub, 1]) })
    .onDrop((s) => {
      const ms = msAt(scaleNow, s.scrub);
      if (ms < 500) return { ...s, scrub: 0, last: { kind: "none" } };
      const adv = advanceLogged(sb.world, ms, sb.off);
      return { ...s, world: adv.world, scrub: 0, last: { kind: "time", ms, lines: adv.lines } };
    })
    .withDropTransition({ easing: "cubic-out", duration: 380 });
}

export function makeScene(geo: Geo): Draggable<SB> {
  // Every state's box, as a drop zone. Static, invisible, and never in the pointer's way.
  const zones: ReactElement[] = [];
  for (const p of geo.panels)
    for (const n of Object.values(p.layout.nodes)) {
      if (n.start) continue;
      const r = nodeRect(geo, p, n.kind)!;
      zones.push(<rect id={zoneId(p.machine, n.kind)} transform={translate(r.x - 4, r.y - 4)} width={r.w + 8} height={r.h + 8} fill="transparent" style={{ pointerEvents: "none" }} />);
    }

  return ({ state: sb, d, draggedId, isTracking }) => {
    const scaleNow = timeScale(sb.world);
    const { x0, x1 } = geo.track;
    const knobX = x0 + sb.scrub * (x1 - x0);
    const scrubMs = sb.scrub > 0 ? msAt(scaleNow, sb.scrub) : 0;

    // The knob stays above the track while it's dragged: an absolute "/1"
    // z-index sorted it under the track's backdrop (z 4), so it vanished.
    const knob = (
      <g id="knob" transform={translate(knobX, geo.track.y)} dragologyZIndex={9} dragologyOnDrag={() => timeSpec(d, sb)} style={{ cursor: "ew-resize" }}>
        <circle r={16} fill={C.time} opacity={draggedId === "knob" ? 0.18 : 0.12} />
        <circle r={9} fill={C.time} />
        <circle r={3} fill="#fff" />
      </g>
    );
    if (isTracking && draggedId === "knob") return <g>{knob}</g>;
    const view = viewOf(sb);
    const placed = placeTokens(sb, view, geo);
    const focusMachines = machinesOn(sb.world, sb.focus).map((m) => m.name);

    // ---------- threads: parent token to its live children ----------
    const linkEls: ReactElement[] = [];
    for (const r of Object.values(view.rows)) {
      const parent = r.parentId ? view.rows[r.parentId] : undefined;
      if (!parent) continue;
      const pm = Object.keys(parent.states)[0];
      const cm = Object.keys(r.states)[0];
      if (!pm || !cm) continue;
      const a = placed.get(tokenId(parent._id, pm));
      const b = placed.get(tokenId(r._id, cm));
      if (!a || !b) continue;
      const final = !!stateOf(manifest(view, cm), r.states[cm].kind)?.final;
      const newest = Object.values(view.rows).filter((x) => x.parentId === parent._id && x.table === r.table).sort((x, y) => y.createdAt - x.createdAt)[0]?._id === r._id;
      if (final && !newest) continue;
      const dx = (b.x - a.x) / 2;
      linkEls.push(
        <g id={`ln-${r._id}`} dragologyZIndex={1}>
          <path
            d={`M${a.x + (Math.sign(dx) * a.w) / 2},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x - (Math.sign(dx) * b.w) / 2},${b.y}`}
            fill="none"
            stroke={C.faint}
            strokeWidth={1}
            strokeDasharray="2 3"
            opacity={final ? 0.4 : 0.8}
            style={{ pointerEvents: "none" }}
          />
        </g>,
      );
    }

    // ---------- tokens ----------
    const tokenEls: ReactElement[] = [];
    for (const p of geo.panels) {
      const m = manifest(sb.world, p.machine);
      for (const r of Object.values(view.rows)) {
        const state = r.states[p.machine];
        if (!state) continue;
        const tid = tokenId(r._id, p.machine);
        const at = placed.get(tid);
        if (!at) continue;
        const final = !!stateOf(m, state.kind)?.final;
        const prog = timerProgress(view, r, p.machine);
        const parent = r.parentId ? view.rows[r.parentId] : undefined;
        const emerge = parent && Object.keys(parent.states)[0] ? tokenId(parent._id, Object.keys(parent.states)[0]) : undefined;
        // Only the sandbox's own world can be dragged, not a mid-pull view of it.
        const draggable = !final && !sb.scrub;
        tokenEls.push(
          token({
            tid,
            at,
            name: r.name,
            ring: prog?.p,
            timing: sb.scrub > 0,
            final,
            selected: sb.sel === tid,
            dragged: draggedId === tid,
            emerge,
            onDrag: draggable ? () => tokenSpec(d, sb, geo, tid, p.machine, r._id, state.kind, false) : undefined,
          }),
        );
      }
      // The ghost: tomorrow's row, on the start dot. Drag it in to be born.
      if (focusMachines.includes(p.machine) && startEvents(sb.world, m).length && !sb.scrub) {
        const start = p.layout.nodes.start;
        if (start) {
          const rowId = nextRowId(sb);
          const tid = tokenId(rowId, p.machine);
          if (!placed.has(tid)) {
            const c = toScreen(geo, p, { x: start.x + start.w / 2, y: start.y + start.h / 2 });
            tokenEls.push(
              token({ tid, at: { ...c, w: 28 }, name: "+", ghost: true, selected: false, dragged: draggedId === tid, onDrag: () => tokenSpec(d, sb, geo, tid, p.machine, rowId, "start", true) }),
            );
          }
        }
      }
    }

    // ---------- time ----------
    const elapsed = view.now - sb.t0;
    const markEls = scaleNow.marks.map((mk) => {
      const passed = scrubMs >= mk.ms;
      return (
        <g id={`mk-${Math.round(mk.ms)}`} transform={translate(x0 + mk.p * (x1 - x0), geo.track.y)}>
          <circle r={4} fill={passed ? C.time : "#fff"} stroke={C.time} strokeWidth={1.4} />
          <text transform={translate(0, 22)} textAnchor="middle" fontSize={10.5} fontFamily={MONO} fill={passed ? C.time : C.muted}>
            {formatSpan(mk.ms)}
          </text>
        </g>
      );
    });
    const track = (
      <g id="track" dragologyZIndex={4}>
        <rect transform={translate(0, geo.track.y - 34)} width={geo.W} height={70} fill={C.paper} />
        <line transform={translate(0, geo.track.y - 34)} x2={geo.W} stroke={C.frame} />
        <g transform={translate(30, geo.track.y)}>
          <circle r={6} fill="none" stroke={C.time} strokeWidth={1.3} />
          <path d="M0,-3 L0,0 L2.2,1.6" fill="none" stroke={C.time} strokeWidth={1.3} strokeLinecap="round" />
        </g>
        <text transform={translate(46, geo.track.y + 5)} fontSize={14} fontFamily={MONO} fontWeight={500} fill={sb.scrub ? C.time : C.text}>
          {"+" + formatClock(elapsed)}
        </text>
        <rect transform={translate(x0, geo.track.y - 1.5)} width={x1 - x0} height={3} rx={1.5} fill="#e6e2f6" />
        <line transform={translate(x0, geo.track.y)} x2={Math.max(0, knobX - x0)} stroke={C.time} strokeWidth={3} strokeLinecap="round" />
        <g>{markEls}</g>
      </g>
    );

    // The dragged token's doors, as zones (only while a drag carries them).
    const doorZones = (sb.zones ?? []).map((z) => <rect id={z.id} transform={translate(z.x, z.y)} width={z.w} height={z.h} fill="transparent" style={{ pointerEvents: "none" }} />);
    return (
      <g>
        <g>{zones}</g>
        <g>{doorZones}</g>
        <g id="dia">
          <g>{linkEls}</g>
          <g>{tokenEls}</g>
        </g>
        {track}
        {knob}
      </g>
    );
  };
}

/** A plain function, not a component: Dragology reads the SVG elements it returns. */
function token(props: { tid: string; at: Placed; timing?: boolean; name: string; ring?: number; final?: boolean; ghost?: boolean; selected: boolean; dragged: boolean; emerge?: string; onDrag?: () => ReturnType<typeof tokenSpec> }) {
  const { at, ghost, dragged } = props;
  const w = at.w;
  const hasRing = props.ring !== undefined;
  const compact = !!at.compact;
  const textX = hasRing && !compact ? -7.5 : 0;
  return (
    <g
      id={props.tid}
      data-tok="1"
      transform={translate(at.x, at.y) + scale(dragged ? 1.08 : 1)}
      dragologyZIndex={dragged ? "/2" : 2}
      dragologyOnDrag={props.onDrag}
      dragologyEmergeFrom={props.emerge}
      style={{ cursor: props.onDrag ? (dragged ? "grabbing" : "grab") : "default" }}
    >
      <rect transform={translate(-w / 2 + 1, -11 + (dragged ? 6 : 2))} width={w - 2} height={22} rx={11} fill="#000" opacity={ghost ? 0 : dragged ? 0.18 : 0.08} />
      {/* The outline: while time is pulled it's the timer filling; otherwise it marks the selected token. */}
      <rect transform={translate(-w / 2 - 3.5, -14.5)} width={w + 7} height={29} rx={14.5} fill="none" stroke={C.time} strokeOpacity={props.timing && hasRing ? 0.18 : 0} strokeWidth={2.4} />
      <rect
        transform={translate(-w / 2 - 3.5, -14.5)}
        width={w + 7}
        height={29}
        rx={14.5}
        fill="none"
        pathLength={1}
        strokeDasharray={props.timing && hasRing ? `${props.ring ?? 0} 1` : "1 0"}
        stroke={props.timing && hasRing ? C.time : C.ink}
        strokeWidth={props.timing && hasRing ? 2.4 : 1.2}
        strokeLinecap="round"
        opacity={props.timing && hasRing ? 1 : props.selected ? 0.3 : 0}
      />
      <rect transform={translate(-w / 2, -11)} width={w} height={22} rx={11} fill={ghost ? "#fff" : props.final ? "#8a847d" : C.ink} stroke={ghost ? C.faint : C.ink} strokeWidth={ghost ? 1.2 : 0} strokeDasharray={ghost ? "3 2.5" : "0"} />
      <text transform={translate(textX, ghost ? 4.5 : 4)} textAnchor="middle" fontSize={ghost ? 15 : 11.5} fontWeight={ghost ? 400 : 550} fill={ghost ? C.muted : "#fff"}>
        {ghost ? props.name : compact ? props.name.slice(0, 1).toUpperCase() : (at.label ?? shortName(props.name))}
      </text>
      <g transform={translate(compact ? 0 : w / 2 - 12, 0)} opacity={hasRing ? 1 : 0}>
        <circle r={compact ? 13 : 5.5} fill="none" stroke={compact ? C.time : "#fff"} strokeOpacity={compact ? 0.15 : 0.22} strokeWidth={2} />
        <path d={arc(props.ring ?? 0, compact ? 13 : 5.5)} fill="none" stroke={compact ? C.time : "#b9adff"} strokeWidth={2} strokeLinecap="round" />
      </g>
    </g>
  );
}
