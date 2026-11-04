// One page's drawing, as a single Dragology draggable: the focus row's
// machines as full lines, its parent and children as compact ones. Every
// token can be dragged. The states it can be dropped into are the results of
// actually sending each event `inspect` allows, so while you hover a station
// the rest of the page (a linked parent, a created child) already shows what
// that step would do.

import { useEffect, useMemo, useRef, useState } from "react";
import { DraggableRenderer, translate, type DragSpecBuilder, type Draggable } from "dragology";
import type { Option, World } from "../../model/types";
import { childrenOf, entityType, inspect, isLinkEvent, machinesOn, manifest, parentOf, rowsOf, send } from "../../model/world";
import { along, at, backArc, edgePoints, layoutLine, rounded, words, type Geo, type LineLayout, type P } from "./layout";
import { colourOf, short, traceOf, type Moved } from "./trace";

export type Page = { kind: "index" } | { kind: "row"; id: string } | { kind: "table"; table: string };

type Target = { key: string; status: "ok" | "refused" | "link"; events: string[]; reason?: string };
type DragInfo = { rowId: string; machine: string; from: string; targets: Target[] };
type Pending = { rowId: string; machine: string; from: string; target: string; options: Option[]; event: string; before: World; moved: Moved[] };
export type CanvasState = {
  world: World;
  pending: Pending | null;
  drag: DragInfo | null;
  hint: { rowId: string; machine: string; target: string; reason: string } | null;
  flash: { moved: Moved[]; primary?: { rowId: string; machine: string }; at: number } | null;
};

// ---------- composition ----------

type Block = {
  id: string;
  rowId: string;
  machine: string;
  full: boolean;
  geo: Geo;
  layout: LineLayout;
  colour: string;
  label?: { text: string; rowId: string; up?: boolean };
  kindX: number;
};
type Heading = { id: string; text: string; count: number; y: number; table: string };
type Comp = { blocks: Block[]; headings: Heading[]; height: number };

const GUTTER = 168;
const X0 = GUTTER + 44;
const FULL = { laneH: 46, maxCol: 170, minCol: 92 };
const COMPACT = { laneH: 12, col: 52 };

function compose(world: World, page: Page, width: number): Comp {
  const blocks: Block[] = [];
  const headings: Heading[] = [];
  let y = 8;
  const add = (rowId: string, full: boolean, label: Block["label"] | undefined, kindX?: number) => {
    const row = world.rows[rowId];
    for (const [i, m] of machinesOn(world, row.table).entries()) {
      const L = layoutLine(m, world);
      const colW = full ? Math.max(FULL.minCol, Math.min(FULL.maxCol, (width - X0 - 150) / Math.max(1, L.cols - 1))) : COMPACT.col;
      const laneH = full ? FULL.laneH : COMPACT.laneH;
      const geo0: Geo = { x0: X0, y0: 0, colW, laneH };
      // Vertical room: lanes, labels, loops above the token, and back arcs.
      let up = -L.laneMin * laneH + (full ? (L.laneMin < 0 ? 44 : 34) : 12);
      let down = L.laneMax * laneH + (full ? 46 : 10);
      if (full)
        for (const e of L.edges.filter((e) => e.back)) {
          const ext = backArc(geo0, L.stations[e.from], L.stations[e.to], 8).extent;
          up = Math.max(up, -ext + 8);
          down = Math.max(down, ext + 8);
        }
      y += up;
      blocks.push({
        id: `${rowId}-${m.name}`,
        rowId,
        machine: m.name,
        full,
        geo: { ...geo0, y0: y },
        layout: L,
        colour: colourOf(world, m.name),
        label: i === 0 ? label : undefined,
        kindX: kindX ?? X0 + (L.cols - 1) * colW + 30,
      });
      y += down + (full ? 6 : 4);
    }
    if (!machinesOn(world, row.table).length && label) {
      // An entity with no machine of its own still gets a row to click.
      y += 14;
      blocks.push({ id: `${rowId}-none`, rowId, machine: "", full: false, geo: { x0: X0, y0: y, colW: 0, laneH: 0 }, layout: null as unknown as LineLayout, colour: "#999", label, kindX: X0 });
      y += 14;
    }
  };
  const group = (rows: string[], table: string, withHeading: boolean) => {
    if (!rows.length) return;
    const type = entityType(world, table);
    if (withHeading) {
      y += 30;
      headings.push({ id: `h-${table}`, text: type?.plural ?? table, count: rows.length, y, table });
      y += 18;
    }
    const machines = machinesOn(world, table);
    const kindX = X0 + Math.max(0, ...machines.map((m) => layoutLine(m, world).cols - 1)) * COMPACT.col + 34;
    for (const id of rows) {
      add(id, false, { text: world.rows[id].name, rowId: id }, kindX);
      if (machines.length > 1) y += 6;
    }
  };

  if (page.kind === "row") {
    const row = world.rows[page.id];
    const parent = row && parentOf(world, row);
    if (parent && machinesOn(world, parent.table).length) {
      add(parent._id, false, { text: parent.name, rowId: parent._id, up: true });
      y += 18;
    }
    if (row) add(row._id, true, undefined);
    const kids = childrenOf(world, page.id);
    const tables = [...new Set(kids.map((k) => k.table))];
    for (const t of tables) group(kids.filter((k) => k.table === t).map((k) => k._id), t, true);
  } else if (page.kind === "table") {
    group(rowsOf(world, page.table).map((r) => r._id), page.table, false);
  }
  return { blocks, headings, height: y + 24 };
}

// ---------- drawing ----------

const INK = "#1f1d1a";
const MUTED = "#8a847c";
const RAIL = "#e4e0da";
const REFUSED = "#b5502e";

const tokId = (rowId: string, machine: string) => `tok-${rowId}-${machine}`;

function stationAt(b: Block, key: string, from: string): P {
  if (key.startsWith("loop:")) return loopAt(b, from, key.slice(5));
  return at(b.geo, b.layout.stations[key]);
}
/** A stay-put event is a teardrop loop off the station's upper left; nested ones grow. */
const loopSize = (full: boolean, i: number) => (full ? 50 + i * 34 : 24 + i * 10);
function loopAt(b: Block, kind: string, event: string): P {
  const loops = b.layout.loops[kind] ?? [];
  const i = Math.max(0, loops.indexOf(event));
  const p = at(b.geo, b.layout.stations[kind]);
  const a = 0.375 * loopSize(b.full, i) + 1;
  return { x: p.x - a, y: p.y - a };
}
/** Where a block's token is drawn in this state. */
function tokenAt(b: Block, s: CanvasState): P | null {
  const row = s.world.rows[b.rowId];
  const cur = row?.states[b.machine]?.kind;
  if (!cur) return null;
  if (s.pending && s.pending.rowId === b.rowId && s.pending.machine === b.machine && s.pending.target.startsWith("loop:")) return loopAt(b, cur, s.pending.target.slice(5));
  if (s.hint && s.hint.rowId === b.rowId && s.hint.machine === b.machine) return stationAt(b, s.hint.target, cur);
  return at(b.geo, b.layout.stations[cur]);
}

function dragSpec(s: CanvasState, d: DragSpecBuilder<CanvasState>, rowId: string, machine: string) {
  const w = s.world;
  const m = manifest(w, machine);
  const from = w.rows[rowId].states[machine].kind;
  const groups = new Map<string, Option[]>();
  for (const o of inspect(w, rowId, machine)) {
    const key = o.to && o.to !== from ? o.to : `loop:${o.event}`;
    groups.set(key, [...(groups.get(key) ?? []), o]);
  }
  const targets: Target[] = [];
  const cands: CanvasState[] = [];
  const base: CanvasState = { ...s, pending: null, hint: null, flash: null, drag: null };
  const hints: [string, string][] = [];
  for (const [key, opts] of groups) {
    const sendable = opts.filter((o) => o.allowed && !isLinkEvent(w, m, o.event));
    if (sendable.length) {
      const res = send(w, rowId, machine, sendable[0].event, { by: sendable[0].by, seed: 7 });
      if (res.ok) {
        targets.push({ key, status: "ok", events: sendable.map((o) => o.event) });
        cands.push({ ...base, world: res.world, pending: { rowId, machine, from, target: key, options: sendable, event: sendable[0].event, before: w, moved: res.moved } });
        continue;
      }
      targets.push({ key, status: "refused", events: [sendable[0].event], reason: res.reason });
      hints.push([key, res.reason ?? "Refused."]);
      continue;
    }
    const linked = opts.find((o) => o.allowed);
    if (linked) {
      const reason = `Only ${linked.by} sends ${linked.event}.`;
      targets.push({ key, status: "link", events: [linked.event], reason });
      hints.push([key, reason]);
    } else {
      targets.push({ key, status: "refused", events: [opts[0].event], reason: opts[0].reason });
      hints.push([key, opts[0].reason ?? "Refused."]);
    }
  }
  const drag: DragInfo = { rowId, machine, from, targets };
  const all = [...cands.map((c) => ({ ...c, drag })), ...hints.map(([target, reason]) => ({ ...base, drag, hint: { rowId, machine, target, reason } }))];
  const still = { ...base, drag };
  return d
    .closest(all.length ? all : [still])
    .whenFar(still, { gap: 46 })
    .withFloating()
    .withBranchTransition(140)
    .onDrop((p) => (p.pending ? { ...p, drag: null } : s));
}

function renderBlock(b: Block, s: CanvasState, d: DragSpecBuilder<CanvasState>, draggedId: string | null, nav: (id: string) => void) {
  const w = s.world;
  const row = w.rows[b.rowId];
  const label = b.label && (
    <g id={`lab-${b.id}`} transform={translate(24, b.geo.y0)} className="dz-link" onClick={() => nav(b.label!.rowId)}>
      <rect x={-6} y={-12} width={GUTTER - 24} height={22} fill="transparent" />
      <text y={4} fontSize={13} fill={INK} fontWeight={500}>
        {b.label.up ? "↑ " : ""}
        {b.label.text}
      </text>
    </g>
  );
  if (!b.machine)
    return (
      <g id={`blk-${b.id}`}>
        {label}
        <text transform={translate(X0 - 20, b.geo.y0 + 4)} fontSize={12} fill={MUTED}>
          {childrenOf(w, b.rowId).length} below
        </text>
      </g>
    );
  const m = manifest(w, b.machine);
  const L = b.layout;
  const t = traceOf(m, row);
  const cur = row.states[b.machine]?.kind;
  const drag = s.drag && s.drag.rowId === b.rowId && s.drag.machine === b.machine ? s.drag : null;
  const target = (k: string) => drag?.targets.find((x) => x.key === k);
  const r = b.full ? 7 : 3.4;
  const sw = b.full ? 5 : 2.6;
  const pendingHere = s.pending && s.pending.rowId === b.rowId && s.pending.machine === b.machine ? s.pending : null;

  const edges = L.edges.filter((e) => !e.back || b.full);
  const geoOf = (e: (typeof edges)[number]) => (e.back ? backArc(b.geo, L.stations[e.from], L.stations[e.to], r + 2) : null);
  const pts = (e: (typeof edges)[number]) => edgePoints(b.geo, L.stations[e.from], L.stations[e.to]);
  const dim = (k: string) => (drag && !target(k) && k !== cur ? 0.32 : 1);

  return (
    <g id={`blk-${b.id}`}>
      {label}
      {b.full && (
        <text transform={translate(24, b.geo.y0 + 4)} fontSize={13} fontWeight={600} fill={b.colour}>
          {m.name}
        </text>
      )}
      {/* where rows are born */}
      {L.starts.map((k) => {
        const p = at(b.geo, L.stations[k]);
        const on = t.born && (t.visited.has(k) || cur === k) && row.history.find((h) => h.machine === b.machine && h.from === "start" && !h.refused)?.to === k;
        const len = b.full ? 30 : 14;
        return (
          <g id={`start-${b.id}-${k}`}>
            <path d={`M${p.x - len},${p.y} L${p.x},${p.y}`} stroke={on ? b.colour : RAIL} strokeWidth={sw} strokeLinecap="round" />
            <circle transform={translate(p.x - len, p.y)} r={b.full ? 3 : 1.6} fill={on ? b.colour : RAIL} />
          </g>
        );
      })}
      {/* rails: untravelled first, travelled on top */}
      {[false, true].map((travelledPass) => (
        <g id={`rails-${b.id}-${travelledPass ? 1 : 0}`}>
          {edges.map((e) => {
            const trav = t.travelled.get(`${e.from}>${e.to}`);
            if (!!trav !== travelledPass) return <g id={`e-${b.id}-${e.from}-${e.to}-${travelledPass ? 1 : 0}`} />;
            const colour = trav ? b.colour : RAIL;
            const arc = geoOf(e);
            const title = `${e.events.join(", ")}${trav ? ` · taken ${trav.count === 1 ? "once" : `${trav.count} times`}` : ""}`;
            return (
              <g id={`e-${b.id}-${e.from}-${e.to}-${travelledPass ? 1 : 0}`} opacity={drag ? 0.5 : 1}>
                {arc ? (
                  <g>
                    <path d={arc.d} fill="none" stroke={colour} strokeWidth={b.full ? 2 : 1.2} strokeDasharray={trav ? undefined : "3 4"} />
                    <path d={arc.arrow} fill="none" stroke={colour} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
                  </g>
                ) : (
                  <path d={rounded(pts(e), b.full ? 14 : 6)} fill="none" stroke={colour} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
                )}
                <path d={arc ? arc.d : rounded(pts(e))} fill="none" stroke="transparent" strokeWidth={12}>
                  <title>{title}</title>
                </path>
              </g>
            );
          })}
        </g>
      ))}
      {/* stations */}
      {Object.values(L.stations).map((st) => {
        const p = at(b.geo, st);
        const seen = t.visited.has(st.kind);
        const stroke = seen ? b.colour : "#cfc9c1";
        const when = t.visited.get(st.kind);
        const labelPos = !b.full ? null : st.lane < 0 ? { x: 9, y: -11, anchor: "start" } : st.lane > 0 ? { x: 13, y: 4, anchor: "start" } : { x: 0, y: 28, anchor: "middle" };
        return (
          <g id={`st-${b.id}-${st.kind}`} transform={translate(p.x, p.y)} opacity={dim(st.kind)}>
            {st.final ? (
              <g>
                <circle r={r + 1} fill="#fff" stroke={stroke} strokeWidth={b.full ? 2.5 : 1.4} />
                <circle r={r - (b.full ? 3.5 : 1.8)} fill={seen ? b.colour : "#cfc9c1"} />
              </g>
            ) : (
              <circle r={r} fill="#fff" stroke={stroke} strokeWidth={b.full ? 2.5 : 1.4} />
            )}
            {labelPos && (
              <text transform={translate(labelPos.x, labelPos.y)} textAnchor={labelPos.anchor as "middle"} fontSize={12} fill={seen || st.kind === cur ? INK : MUTED} fontWeight={st.kind === cur ? 600 : 400}>
                {words(st.kind)}
                <tspan dx={6} fontSize={10.5} fill={MUTED} fontWeight={400}>
                  {labelPos.anchor === "start" && when !== undefined ? short(w.now - when) : ""}
                </tspan>
              </text>
            )}
            {labelPos && (
              <text transform={translate(labelPos.x, labelPos.y + 13)} textAnchor="middle" fontSize={10.5} fill={MUTED} className="dz-num">
                {labelPos.anchor !== "start" && when !== undefined ? short(w.now - when) : ""}
              </text>
            )}
            <circle r={r + 5} fill="transparent">
              <title>{`${words(st.kind)}${when !== undefined ? ` · last here ${short(w.now - when)} ago` : ""}${st.final ? " · final" : ""}`}</title>
            </circle>
          </g>
        );
      })}
      {/* refused attempts, and steps a link made */}
      {b.full &&
        t.refusals.map((f, i) => {
          const p =
            f.to && f.to !== f.from && L.stations[f.to]
              ? (() => {
                  const e = L.edges.find((e) => e.from === f.from && e.to === f.to);
                  if (!e) return at(b.geo, L.stations[f.to!]);
                  const arc = geoOf(e);
                  return arc ? arc.point(0.5) : along(pts(e), 0.62);
                })()
              : loopAt(b, f.from, f.event);
          return (
            <g id={`ref-${b.id}-${i}`} transform={translate(p.x + (i % 3) * 3, p.y - 11 - (i % 3) * 3)} opacity={drag ? 0.3 : 1}>
              <path d="M-3,-3 L3,3 M3,-3 L-3,3" stroke={REFUSED} strokeWidth={1.6} strokeLinecap="round" />
              <circle r={7} fill="transparent">
                <title>{`${f.event} refused ${short(w.now - f.at)} ago: ${f.reason}`}</title>
              </circle>
            </g>
          );
        })}
      {b.full &&
        L.edges.map((e) => {
          const via = t.travelled.get(`${e.from}>${e.to}`)?.via;
          if (!via) return <g id={`via-${b.id}-${e.from}-${e.to}`} />;
          const arc = geoOf(e);
          const p = arc ? arc.point(0.5) : along(pts(e), 0.74);
          return (
            <g id={`via-${b.id}-${e.from}-${e.to}`} transform={translate(p.x, p.y)}>
              <circle r={4.6} fill={colourOf(w, via.machine)} stroke="#fff" strokeWidth={2} />
              <title>{`Moved by ${via.machine}${w.rows[via.rowId] ? ` on ${w.rows[via.rowId].name}` : ""}, ${short(w.now - via.at)} ago`}</title>
            </g>
          );
        })}
      {/* events that stay put: little loops over the current station */}
      {cur &&
        (b.full || drag || pendingHere) &&
        (L.loops[pendingHere ? pendingHere.from : cur] ?? []).map((ev, i) => {
          const kind = pendingHere ? pendingHere.from : cur;
          const p = at(b.geo, L.stations[kind]);
          const tg = target(`loop:${ev}`);
          const taken = t.loops.get(`${kind}:${ev}`);
          const z = loopSize(b.full, i);
          const r0 = r + 2;
          const colour = taken ? b.colour : "#cfc9c1";
          return (
            <g id={`loop-${b.id}-${ev}`} transform={translate(p.x, p.y)} opacity={drag && !tg ? 0.3 : 1}>
              <path d={`M${-1},${-r0} C${-3},${-z} ${-z},${-3} ${-r0},${-1}`} fill="none" stroke={colour} strokeWidth={b.full ? 2 : 1.2} strokeDasharray={taken ? undefined : "3 3"} />
              <path d={`M${-r0 - 5},${-5} L${-r0},${-1} L${-r0 - 6},${1}`} fill="none" stroke={colour} strokeWidth={b.full ? 1.6 : 1} strokeLinecap="round" strokeLinejoin="round" />
              <path d={`M${-1},${-r0} C${-3},${-z} ${-z},${-3} ${-r0},${-1}`} fill="none" stroke="transparent" strokeWidth={10}>
                <title>{`${ev}: stays ${words(kind)}${taken ? ` · taken ${taken}×` : ""}`}</title>
              </path>
            </g>
          );
        })}
      {/* while dragging: where it can go, and where it can't */}
      {drag &&
        drag.targets.map((tg) => {
          const p = stationAt(b, tg.key, drag.from);
          const ok = tg.status === "ok";
          const hr = b.full ? 14 : 8;
          const isLoop = tg.key.startsWith("loop:");
          const below = !isLoop && L.stations[tg.key]?.lane > 0;
          const side = below || isLoop || L.stations[tg.key]?.lane < 0;
          return (
            <g id={`tg-${b.id}-${tg.key.replace(":", "-")}`} transform={translate(p.x, p.y)}>
              <circle r={hr} fill={ok ? b.colour : "none"} fillOpacity={0.13} stroke={ok ? b.colour : tg.status === "refused" ? REFUSED : MUTED} strokeWidth={1.5} strokeDasharray={ok ? undefined : "3 3"} />
              {b.full && ok && (
                <text transform={translate(side ? -hr - 5 : 0, side ? 4 : -hr - 6)} textAnchor={side ? "end" : "middle"} fontSize={10.5} fontWeight={600} fill={b.colour} className="dz-mono">
                  {tg.events.join(" / ")}
                </text>
              )}
            </g>
          );
        })}
      {/* the reason, when hovering a station it can't go to */}
      {s.hint &&
        s.hint.rowId === b.rowId &&
        s.hint.machine === b.machine &&
        (() => {
          const p = stationAt(b, s.hint.target, s.drag?.from ?? cur!);
          const tw = Math.min(320, s.hint.reason.length * 6.6 + 24);
          const above = p.y - b.geo.y0 <= 0;
          return (
            <g id={`hint-${b.id}`} transform={translate(Math.max(GUTTER, p.x - tw / 2), p.y + (above ? -52 : 24))}>
              <rect width={tw} height={26} rx={7} fill="#fff" stroke={REFUSED} strokeOpacity={0.5} />
              <text transform={translate(11, 17)} fontSize={12} fill={INK}>
                {s.hint.reason}
              </text>
            </g>
          );
        })()}
      {/* ghost where it was, while a step waits to be confirmed */}
      {pendingHere && !pendingHere.target.startsWith("loop:") && (
        <g id={`ghost-${b.id}`} transform={translate(at(b.geo, L.stations[pendingHere.from]).x, at(b.geo, L.stations[pendingHere.from]).y)}>
          <circle r={b.full ? 11 : 6} fill="none" stroke={b.colour} strokeWidth={1.5} strokeDasharray="3 3" />
        </g>
      )}
      {cur && renderToken(b, s, d, draggedId, cur)}
      {!b.full && cur && (
        <g id={`kind-${b.id}`} transform={translate(b.kindX, b.geo.y0 + 4)}>
          <text fontSize={12} fill={b.colour} fontWeight={500}>
            <tspan fill={MUTED} fontWeight={400}>
              {machinesOn(w, row.table).length > 1 ? `${m.name} ` : ""}
            </tspan>
            <tspan>{words(cur)}</tspan>
            <tspan fill={MUTED} fontWeight={400} fontSize={11} dx={7}>
              {t.enteredAt !== undefined ? short(w.now - t.enteredAt) : ""}
            </tspan>
          </text>
        </g>
      )}
    </g>
  );
}

function renderToken(b: Block, s: CanvasState, d: DragSpecBuilder<CanvasState>, draggedId: string | null, cur: string) {
  const w = s.world;
  const row = w.rows[b.rowId];
  const id = tokId(b.rowId, b.machine);
  const p = tokenAt(b, s)!;
  const final = b.layout.stations[cur]?.final;
  const canDrag = !final && !s.pending && !s.flash;
  const R = b.full ? 10 : 5.6;
  const timers = row.timers[b.machine] ?? [];
  const soon = timers.length ? timers.reduce((a, c) => (c.dueAt < a.dueAt ? c : a)) : undefined;
  const entered = traceOf(manifest(w, b.machine), row).enteredAt ?? w.now;
  // An `after` timer fills over its own length. (The model re-times overdue
  // timers to fall due soon, so time-since-entered would overstate it.)
  const after = soon && manifest(w, b.machine).states.find((x) => x.kind === cur)?.timers.find((x) => x.event === soon.event)?.after;
  const frac = !soon ? 0 : Math.max(0, Math.min(1, after ? 1 - (soon.dueAt - w.now) / after : (w.now - entered) / Math.max(1, soon.dueAt - entered)));
  const ringR = R + (b.full ? 5.5 : 3.2);
  const C = 2 * Math.PI * ringR;
  const flashing = s.flash?.moved.some((x) => x.rowId === b.rowId && x.machine === b.machine);
  return (
    <g
      id={id}
      transform={translate(p.x, p.y)}
      dragologyZIndex={draggedId === id ? "/1" : 1}
      dragologyOnDrag={canDrag ? () => dragSpec(s, d, b.rowId, b.machine) : undefined}
      className={canDrag ? "dz-token" : undefined}
    >
      {/* Fixed structure (no nested ids, nothing conditional): the ring and
          its countdown are always drawn, just invisible without a timer. */}
      <circle className={flashing ? "dz-pulse" : undefined} r={R} fill={b.colour} opacity={flashing ? 1 : 0} />
      <circle r={ringR} fill="none" stroke={b.colour} strokeOpacity={soon ? 0.18 : 0} strokeWidth={b.full ? 3 : 1.6} />
      <circle r={ringR} fill="none" stroke={b.colour} strokeOpacity={soon ? 1 : 0} strokeWidth={b.full ? 3 : 1.6} strokeDasharray={`${(frac * C).toFixed(2)} ${C.toFixed(2)}`} transform="rotate(-90)" strokeLinecap="round" />
      <circle r={R + 2.5} fill="#fff" />
      <circle r={R} fill={b.colour} />
      <circle r={R * 0.34} fill="#fff" />
      <text transform={translate(ringR + 5, -ringR + 2)} fontSize={10.5} fill={b.colour} className="dz-num">
        {b.full && soon ? (soon.dueAt > w.now ? short(soon.dueAt - w.now) : "due") : ""}
      </text>
      <title>{`${words(cur)}${soon ? ` · ${soon.event} in ${short(soon.dueAt - w.now)}` : ""}${canDrag ? " · drag to step" : ""}`}</title>
    </g>
  );
}

/** Dashed links from the step you took to every other token it moved. */
function renderLinks(comp: Comp, s: CanvasState) {
  const src = s.pending ?? s.flash?.primary;
  const moved = s.pending?.moved ?? s.flash?.moved ?? [];
  if (!src) return <g id="links" />;
  const find = (rowId: string, machine: string) => comp.blocks.find((b) => b.rowId === rowId && b.machine === machine);
  const a = find(src.rowId, src.machine);
  const pa = a && tokenAt(a, s);
  return (
    <g id="links" className={s.flash ? "dz-fade" : undefined}>
      {moved
        .filter((x) => !(x.rowId === src.rowId && x.machine === src.machine))
        .map((x) => {
          const b = find(x.rowId, x.machine);
          const pb = b && tokenAt(b, s);
          if (!pa || !pb) return <g id={`lk-${x.rowId}-${x.machine}`} />;
          const mx = Math.max(pa.x, pb.x) + 40 + Math.abs(pa.y - pb.y) * 0.15;
          return (
            <g id={`lk-${x.rowId}-${x.machine}`}>
              <path d={`M${pa.x + 14},${pa.y} C${mx},${pa.y} ${mx},${pb.y} ${pb.x + 14},${pb.y}`} fill="none" stroke={INK} strokeOpacity={0.55} strokeWidth={1.3} strokeDasharray="4 4" />
              <circle transform={translate(pb.x + 14, pb.y)} r={2.4} fill={INK} fillOpacity={0.55} />
            </g>
          );
        })}
    </g>
  );
}

// ---------- the component ----------

export function Canvas({ state, setState, page, nav, onDragging }: { state: CanvasState; setState: (s: CanvasState) => void; page: Page; nav: (rowId: string) => void; onDragging: (on: boolean) => void }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1100);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(720, Math.floor(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const navRef = useRef(nav);
  navRef.current = nav;

  const draggable: Draggable<CanvasState> = useMemo(
    () =>
      ({ state: s, d, draggedId }) => {
        const comp = compose(s.world, page, width);
        return (
          <g>
            {comp.headings.map((h) => (
              <g id={h.id} transform={translate(24, h.y)}>
                <text fontSize={15} fontWeight={600} fill={INK}>
                  {h.text}
                  <tspan fill={MUTED} fontWeight={400} dx={8}>
                    {h.count}
                  </tspan>
                </text>
              </g>
            ))}
            {comp.blocks.map((b) => renderBlock(b, s, d, draggedId, (id) => navRef.current(id)))}
            {renderLinks(comp, s)}
          </g>
        );
      },
    [page, width],
  );
  const comp = compose(state.world, page, width);

  return (
    <div className="dz-canvas" ref={wrap}>
      <DraggableRenderer
        draggable={draggable}
        state={state}
        onDropState={setState}
        onDragStatus={(st) => onDragging(st.type === "dragging")}
        width={width}
        height={comp.height}
      />
      {state.pending && <Confirm comp={comp} state={state} setState={setState} width={width} />}
    </div>
  );
}

function Confirm({ comp, state, setState, width }: { comp: Comp; state: CanvasState; setState: (s: CanvasState) => void; width: number }) {
  const p = state.pending!;
  const b = comp.blocks.find((x) => x.rowId === p.rowId && x.machine === p.machine);
  const opt = p.options.find((o) => o.event === p.event)!;
  const [fields, setFields] = useState<Record<string, string>>({});
  const missing = opt.fields.filter((f) => !f.endsWith("?") && !fields[f]?.trim());
  const w = state.world;
  const cancel = () => setState({ ...state, world: p.before, pending: null });
  const confirm = () => {
    const payload = Object.fromEntries(Object.entries(fields).filter(([, v]) => v.trim()).map(([k, v]) => [k.replace(/\?$/, ""), isNaN(Number(v)) ? v : Number(v)]));
    const res = Object.keys(payload).length ? send(p.before, p.rowId, p.machine, p.event, { by: opt.by, payload, seed: 7 }) : { world: w, moved: p.moved };
    setState({ world: res.world, pending: null, drag: null, hint: null, flash: { moved: res.moved, primary: { rowId: p.rowId, machine: p.machine }, at: Date.now() } });
  };
  const choose = (event: string) => {
    const o = p.options.find((x) => x.event === event)!;
    const res = send(p.before, p.rowId, p.machine, event, { by: o.by, seed: 7 });
    setState({ ...state, world: res.world, pending: { ...p, event, moved: res.moved } });
    setFields({});
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") cancel();
      if (e.key === "Enter" && !missing.length) confirm();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });
  if (!b) return null;
  const pos = tokenAt(b, state)!;
  const others = p.moved.filter((x) => !(x.rowId === p.rowId && x.machine === p.machine));
  const left = Math.min(pos.x + 26, width - 300);
  const by = opt.by === "timer" ? "timer, fired early" : `from ${opt.by}`;
  return (
    <div className="dz-confirm" style={{ left, top: pos.y + 22 }}>
      <div className="dz-confirm-events">
        {p.options.map((o) => (
          <button key={o.event} className={o.event === p.event ? "on" : ""} onClick={() => choose(o.event)} disabled={p.options.length === 1}>
            {o.event}
          </button>
        ))}
        <span className="dz-by">{by}</span>
      </div>
      {opt.fields.map((f) => (
        <label key={f} className="dz-field">
          <span>{f.replace(/\?$/, "")}</span>
          <input autoFocus value={fields[f] ?? ""} placeholder={f.endsWith("?") ? "optional" : ""} onChange={(e) => setFields({ ...fields, [f]: e.target.value })} />
        </label>
      ))}
      {others.length > 0 && (
        <ul className="dz-also">
          {others.map((x) => (
            <li key={x.rowId + x.machine}>
              <i style={{ background: colourOf(w, x.machine) }} />
              {x.rowId === p.rowId ? x.machine : w.rows[x.rowId]?.name}
              <span>
                {x.from === "start" ? "new" : words(x.from)} → {words(x.to)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <div className="dz-confirm-actions">
        <button className="dz-icon" onClick={cancel} title="Put it back (Esc)" aria-label="Cancel">
          <svg width="14" height="14" viewBox="0 0 14 14">
            <path d="M3,3 L11,11 M11,3 L3,11" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
        <button className="dz-send" onClick={confirm} disabled={missing.length > 0} title="Send (Enter)">
          Send
        </button>
      </div>
    </div>
  );
}
