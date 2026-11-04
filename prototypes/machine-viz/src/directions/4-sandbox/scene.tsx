// The whole canvas is one Dragology draggable: every machine's diagram, the
// tokens on them, and the time track. One state (SB) drives it all, so a drop
// on one machine previews and animates every row it moves elsewhere.
import { inOrder, param, scale, translate, type Draggable, type DragSpecBuilder } from "dragology";
import type { ReactElement } from "react";
import type { Row, Scenario, World } from "../../model/types";
import { isLinkEvent, machinesOn, manifest, senderOf, stateOf } from "../../model/world";
import { arrowHead, labelWidth, roundedPath, NODE_H, type Dir, type MachineLayout } from "./layout";
import {
  advanceLogged, birthTargets, formatClock, formatSpan, msAt, nextRowId, startEvents, targetsFor, timeScale, timerProgress, tokenId,
  type SB, type Target, type Tone,
} from "./sandbox";

export const C = {
  paper: "#f6f5f2",
  panel: "#ffffff",
  frame: "#e8e5e0",
  node: "#fbfaf8",
  nodeLine: "#d3cec7",
  edge: "#cdc8c1",
  text: "#36322e",
  muted: "#8b857d",
  faint: "#b3aea7",
  ink: "#26231f",
  ok: "#2f8a62",
  okSoft: "#eef7f2",
  no: "#c4472f",
  noSoft: "#fcf1ee",
  time: "#6b5bd6",
  timeSoft: "#ece9fb",
};
export const MONO = 'ui-monospace, "SF Mono", Menlo, monospace';

export type PanelGeo = { machine: string; table: string; x: number; y: number; w: number; h: number; top: number; layout: MachineLayout; head: string; sub?: string };
export type Geo = { panels: PanelGeo[]; s: number; ox: number; oy: number; W: number; H: number; track: { x0: number; x1: number; y: number } };
export type Api = { select: (tid: string) => void; pathTo: (machine: string, kind: string) => void };

const HEAD = 26;
const GAP = 16;
const TRACK_H = 70;

/**
 * Flows every panel (the entity's machines, then its related tables') into
 * rows, trying each machine left-to-right and top-down, and keeps whichever
 * mix lets the whole picture be drawn biggest.
 */
export function arrange(tables: string[], layouts: Record<string, Record<Dir, MachineLayout>>, scenario: Scenario, W: number, H: number): Geo {
  const pad = 22;
  const availW = W - pad * 2, availH = H - TRACK_H - pad - 8;
  const items = tables.flatMap((table) => {
    const ms = machinesOn(scenario, table).filter((m) => layouts[m.name]);
    const type = scenario.entities.find((e) => e.table === table);
    return ms.map((m, i) => ({ machine: m.name, table, head: i === 0 ? (type?.singular ?? table) : "", sub: ms.length > 1 ? m.name : undefined }));
  });
  const flow = (dirs: Dir[], width: number) => {
    const panels: PanelGeo[] = [];
    let x = 0, y = 0, rowH = 0, maxW = 0;
    items.forEach((it, i) => {
      const l = layouts[it.machine][dirs[i]];
      const w = l.w, h = l.h + HEAD;
      if (x > 0 && x + w > width) {
        y += rowH + GAP;
        x = 0;
        rowH = 0;
      }
      panels.push({ ...it, x, y, w, h, top: HEAD, layout: l });
      x += w + GAP;
      maxW = Math.max(maxW, x - GAP);
      rowH = Math.max(rowH, h);
    });
    return { panels, w: maxW, h: y + rowH };
  };
  let best: { s: number; panels: PanelGeo[]; w: number; downs: number } | undefined;
  const n = items.length;
  for (let mask = 0; mask < 1 << n; mask++) {
    const dirs = items.map((_, i) => ((mask >> i) & 1 ? "DOWN" : "RIGHT") as Dir);
    const downs = dirs.filter((d) => d === "DOWN").length;
    for (let s = 1.15; s >= 0.4; s -= 0.025) {
      const f = flow(dirs, availW / s);
      if (f.w * s <= availW && f.h * s <= availH) {
        // Prefer left-to-right unless top-down buys real size.
        if (!best || s > best.s + 0.04 || (s > best.s - 0.001 && downs < best.downs)) best = { s, panels: f.panels, w: f.w, downs };
        break;
      }
    }
  }
  if (!best) {
    const f = flow(items.map(() => "RIGHT"), availW / 0.4);
    best = { s: 0.4, panels: f.panels, w: f.w, downs: 0 };
  }
  return { panels: best.panels, s: best.s, ox: pad + Math.max(0, (availW - best.w * best.s) / 2), oy: pad, W, H, track: { x0: 150, x1: W - 48, y: H - TRACK_H / 2 - 6 } };
}

// ---------- geometry helpers ----------

const pillWidth = (name: string, ring: boolean, max = 14) => Math.ceil(Math.min(name.length, max) * 6.5 + 22 + (ring ? 15 : 0));
const shortName = (name: string, max = 14) => (name.length > max ? name.slice(0, max - 1) + "…" : name);

/** `compact`: a crowded state shows each token as a round chip with its initial. */
type Placed = { x: number; y: number; w: number; compact?: boolean; label?: string };

function slotOf(p: PanelGeo, key: string): { x: number; y: number; nodeW: number } | undefined {
  const node = p.layout.nodes[key];
  if (node) return { x: p.x + node.x + node.w / 2, y: p.y + p.top + node.y + NODE_H - 19, nodeW: node.w };
  if (key.startsWith("loop-")) {
    const ev = key.slice(5);
    const e = p.layout.edges.find((x) => x.loop && x.events[0] === ev);
    if (e?.label) return { x: p.x + e.label.x + e.label.w / 2, y: p.y + p.top + e.label.y + e.label.h / 2, nodeW: 0 };
  }
}

function placeTokens(sb: SB, view: World, geo: Geo): Map<string, Placed> {
  const out = new Map<string, Placed>();
  for (const p of geo.panels) {
    const byKind = new Map<string, Row[]>();
    for (const r of Object.values(view.rows).sort((a, b) => a.createdAt - b.createdAt || a._id.localeCompare(b._id))) {
      const k = r.states[p.machine]?.kind;
      if (!k) continue;
      const tid = tokenId(r._id, p.machine);
      if (sb.pose?.tokenId === tid) {
        const at = slotOf(p, sb.pose.key);
        if (at) out.set(tid, { x: at.x, y: at.y, w: pillWidth(r.name, !!r.timers[p.machine]?.length) });
        continue;
      }
      byKind.set(k, [...(byKind.get(k) ?? []), r]);
    }
    for (const [k, rows] of byKind) {
      const at = slotOf(p, k);
      if (!at) continue;
      const ws = rows.map((r) => pillWidth(r.name, !!r.timers[p.machine]?.length));
      const total = ws.reduce((a, b) => a + b, 0) + 4 * (rows.length - 1);
      const room = at.nodeW - 14;
      if (rows.length === 1 && ws[0] > room && at.nodeW) {
        // One long name in a narrow state: shorten it to fit.
        const r = rows[0];
        const ring = !!r.timers[p.machine]?.length;
        const max = Math.max(3, Math.floor((room - 22 - (ring ? 15 : 0)) / 6.5));
        out.set(tokenId(r._id, p.machine), { x: at.x, y: at.y, w: pillWidth(r.name, ring, max), label: shortName(r.name, max) });
      } else if (total <= room || rows.length === 1) {
        let x = at.x - total / 2;
        rows.forEach((r, i) => {
          out.set(tokenId(r._id, p.machine), { x: x + ws[i] / 2, y: at.y, w: ws[i] });
          x += ws[i] + 4;
        });
      } else {
        // Too many for name pills: round chips side by side, overlapping only if they must.
        const cw = 24;
        const step = Math.min(cw + 4, (room - cw) / (rows.length - 1));
        const span = cw + step * (rows.length - 1);
        rows.forEach((r, i) => out.set(tokenId(r._id, p.machine), { x: at.x - span / 2 + cw / 2 + i * step, y: at.y, w: cw, compact: true }));
      }
    }
  }
  return out;
}

const toneColor: Record<Tone, string> = { ok: C.ok, guard: C.no, order: C.no, sender: C.faint, timer: C.time };

function arc(p: number, r = 5.5): string {
  if (p <= 0.001) return `M0,${-r}`;
  if (p >= 0.999) return `M0,${-r} A${r},${r} 0 1 1 0,${r} A${r},${r} 0 1 1 0,${-r}`;
  const a = p * Math.PI * 2;
  return `M0,${-r} A${r},${r} 0 ${p > 0.5 ? 1 : 0} 1 ${r * Math.sin(a)},${-r * Math.cos(a)}`;
}

// ---------- the draggable ----------

const viewCache = new WeakMap<World, Map<number, World>>();
function viewOf(sb: SB): World {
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

const clean = (sb: SB): SB => ({ ...sb, drag: undefined, pose: undefined, notice: undefined, last: undefined });

function tokenSpec(d: DragSpecBuilder<SB>, sb: SB, tid: string, machine: string, rowId: string, from: string, ghost: boolean) {
  const targets: Target[] = ghost ? birthTargets(sb, machine) : targetsFor(sb, rowId, machine);
  const base = clean(sb);
  const info = (aim?: string) => ({ tokenId: tid, machine, from, aim, targets });
  const name = sb.world.rows[rowId]?.name ?? "new";
  const cands: SB[] = targets.map((t) =>
    t.tone === "ok" && t.result
      ? { ...base, world: t.result.world, last: t.result.last, sel: tid, nextId: ghost ? sb.nextId + 1 : sb.nextId, drag: info(t.key), pose: t.loop ? { tokenId: tid, key: t.key, tone: "ok" } : undefined }
      : { ...base, drag: info(t.key), pose: { tokenId: tid, key: t.key, tone: t.tone, reason: t.reason, guard: t.guard }, last: { kind: "refused", name, machine, event: t.event, reason: t.reason ?? "", tone: t.tone, guard: t.guard } },
  );
  const home: SB = { ...base, drag: info(), last: { kind: "none" } };
  return d
    .closest(cands)
    .whenFar(home, { gap: 58 })
    .withFloating()
    .changeResult((r) => ({
      dropTransition: r.dropState.last?.kind === "step" ? { easing: "cubic-out", duration: 260 } : { easing: "elastic-out", duration: 820 },
    }))
    .onDrop((s) => ({
      ...s,
      drag: undefined,
      pose: undefined,
      notice: s.last?.kind === "refused" ? { tokenId: tid, text: s.last.reason, tone: s.last.tone } : undefined,
    }));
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

export function makeScene(geo: Geo, api: { current: Api }): Draggable<SB> {
  return ({ state: sb, d, draggedId, isTracking }) => {
    const scaleNow = timeScale(sb.world);
    const { x0, x1 } = geo.track;
    const knobX = x0 + sb.scrub * (x1 - x0);
    const scrubMs = sb.scrub > 0 ? msAt(scaleNow, sb.scrub) : 0;

    const knob = (
      <g id="knob" transform={translate(knobX, geo.track.y)} dragologyZIndex={draggedId === "knob" ? "/1" : 5} dragologyOnDrag={() => timeSpec(d, sb)} style={{ cursor: "ew-resize" }}>
        <circle r={16} fill={C.time} opacity={0.12} />
        <circle r={9} fill={C.time} />
        <circle r={3} fill="#fff" />
      </g>
    );
    // Tracking renders only need to find the dragged element.
    if (isTracking && draggedId === "knob") return <g>{knob}</g>;
    const view = viewOf(sb);

    const placed = placeTokens(sb, view, geo);
    const hints = sb.drag ?? (sb.sel && !sb.scrub ? selHints(sb) : undefined);
    const hintMap = new Map((hints?.targets ?? []).map((t) => [t.key, t]));
    const focusMachines = machinesOn(sb.world, sb.focus).map((m) => m.name);
    // A state with a token in it moves its name up to make room.
    const occupied = new Set(Object.values(view.rows).flatMap((r) => Object.entries(r.states).map(([m, st]) => `${m}:${st.kind}`)));

    // ---------- panels: only what changes (the static drawing is <StaticDiagram>) ----------
    const panels = geo.panels.map((p) => {
      const hinted = hints?.machine === p.machine;
      const m = manifest(sb.world, p.machine);
      const aimedEdge = hinted && hints!.aim ? p.layout.edges.find((e) => e.from === hints!.from && (e.loop ? `loop-${e.events[0]}` : e.to) === hints!.aim) : undefined;
      const aimPts = aimedEdge ? aimedEdge.points.map((q) => ({ x: q.x, y: q.y + p.top })) : [];
      const loopEls = p.layout.edges
        .filter((e) => e.loop && e.label)
        .map((e) => {
          const key = `loop-${e.events[0]}`;
          const hint = hinted && e.from === hints!.from ? hintMap.get(key) : undefined;
          const aimed = !!hint && hints!.aim === key;
          const w = labelWidth(e.events.join(" · "));
          return (
            <g transform={translate(e.label!.x + e.label!.w / 2 - w / 2, e.label!.y + p.top)} data-loop={`${p.machine}:${e.events[0]}`}>
              <rect transform={translate(-4, -4)} width={w + 8} height={e.label!.h + 8} rx={8} fill={hint?.tone === "ok" ? C.okSoft : C.noSoft} fillOpacity={aimed ? 0.6 : 0} stroke={hint ? toneColor[hint.tone] : C.panel} strokeOpacity={hint ? 1 : 0} strokeWidth={1.2} strokeDasharray={hint && hint.tone !== "ok" ? "3 3" : "0"} />
            </g>
          );
        });
      const nodeEls = Object.values(p.layout.nodes)
        .filter((n) => !n.start)
        .map((n) => {
          const hint = hinted && n.kind !== hints!.from ? hintMap.get(n.kind) : undefined;
          const aimed = !!hint && hints!.aim === n.kind;
          const timers = stateOf(m, n.kind)?.timers ?? [];
          const tone = hint?.tone ?? "ok";
          return (
            <g transform={translate(n.x, n.y + p.top)} data-node={`${p.machine}:${n.kind}`} onClick={() => api.current.pathTo(p.machine, n.kind)} style={{ cursor: "pointer" }}>
              <rect transform={translate(-4, -4)} width={n.w + 8} height={n.h + 8} rx={14} fill="none" stroke={hint ? toneColor[tone] : C.panel} strokeOpacity={hint ? 1 : 0} strokeWidth={aimed ? 2 : 1.3} strokeDasharray={hint && tone !== "ok" ? "4 3" : "0"} />
              <rect transform={translate(0.5, 0.5)} width={n.w - 1} height={n.h - 1} rx={9.5} fill={tone === "ok" ? C.okSoft : tone === "timer" ? C.timeSoft : C.noSoft} fillOpacity={aimed ? 1 : 0} />
              <g transform={translate(n.w / 2, occupied.has(`${p.machine}:${n.kind}`) ? 19 : n.h / 2 + 4.5)}>
                <text textAnchor="middle" fontSize={12.5} fontWeight={550} fill={n.final ? C.muted : C.text}>
                  {n.kind}
                </text>
                <text transform={translate(n.kind.length * 3.6 + 9, 0)} textAnchor="middle" fontSize={11} fill={C.time} opacity={timers.length ? 0.9 : 0}>
                  ◷
                </text>
              </g>
            </g>
          );
        });
      return (
        <g id={`pn-${p.machine}`} transform={translate(p.x, p.y)} dragologyZIndex={0}>
          <path d={aimPts.length ? roundedPath(aimPts) : "M0,0"} fill="none" stroke={C.ink} strokeWidth={1.8} strokeOpacity={aimPts.length ? 1 : 0} />
          <path d={aimPts.length ? arrowHead(aimPts) : "M0,0"} fill={C.ink} fillOpacity={aimPts.length ? 1 : 0} />
          <g>{loopEls}</g>
          <g>{nodeEls}</g>
        </g>
      );
    });

    // ---------- links: parent token to its live children ----------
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
          <path d={`M${a.x + Math.sign(dx) * a.w / 2},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x - Math.sign(dx) * b.w / 2},${b.y}`} fill="none" stroke={C.faint} strokeWidth={1} strokeDasharray="2 3" opacity={final ? 0.45 : 0.85} />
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
        // Only this sandbox's own world can be dragged, not a mid-scrub view of it.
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
            onDrag: draggable ? () => tokenSpec(d, sb, tid, p.machine, r._id, state.kind, false) : undefined,
            onClick: () => api.current.select(tid),
          }),
        );
      }
      // The ghost: tomorrow's row, sitting on the start dot. Drag it in to be born.
      if (focusMachines.includes(p.machine) && startEvents(sb.world, m).length && !sb.scrub) {
        const start = p.layout.nodes.start;
        if (start) {
          const rowId = nextRowId(sb);
          const tid = tokenId(rowId, p.machine);
          if (!placed.has(tid))
            tokenEls.push(
              token({
                tid,
                at: { x: p.x + start.x + start.w / 2, y: p.y + p.top + start.y + start.h / 2, w: 30 },
                name: "+",
                ghost: true,
                selected: false,
                dragged: draggedId === tid,
                onDrag: () => tokenSpec(d, sb, tid, p.machine, rowId, "start", true),
              }),
            );
        }
      }
    }

    // ---------- bubbles: why a target refuses ----------
    const bubbleEls: ReactElement[] = [];
    // `y` is where the bubble's bottom edge sits; long messages wrap to two or three lines.
    const bubble = (id: string, x: number, y: number, text: string, tone: Tone) => {
      const lines = wrap((tone === "timer" ? "◷ " : tone === "sender" ? "↗ " : "⊘ ") + text, 40);
      const w = Math.ceil(Math.max(...lines.map((l) => l.length)) * 5.75 + 26);
      const h = lines.length * 15 + 11;
      bubbleEls.push(
        <g id={id} transform={translate(x, y)} dragologyZIndex={"/3"} dragologyTransition={false}>
          <rect transform={translate(-w / 2, -h)} width={w} height={h} rx={Math.min(12, h / 2)} fill="#fff" stroke={toneColor[tone]} strokeWidth={1.2} />
          <g transform={translate(-w / 2 + 13, -h + 16.5)}>
            {lines.map((l, i) => (
              <text transform={translate(0, i * 15)} fontSize={11.5} fill={tone === "sender" ? C.muted : toneColor[tone]}>
                {l}
              </text>
            ))}
          </g>
        </g>,
      );
    };
    if (sb.pose?.reason) {
      const p = geo.panels.find((x) => x.machine === sb.drag?.machine);
      const at = p && slotOf(p, sb.pose.key);
      // Above the target state (or loop label), clear of the token that's floating over it.
      if (at) bubble(`bb-${sb.pose.key}`, at.x, at.y - (at.nodeW ? NODE_H - 19 + 8 : 16), sb.pose.reason, sb.pose.tone);
    }
    if (sb.notice) {
      const at = placed.get(sb.notice.tokenId);
      if (at) bubble(`nt-${sb.notice.tokenId}`, at.x, at.y - 18, sb.notice.text, sb.notice.tone);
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
        <text transform={translate(28, geo.track.y + 5)} fontSize={13} fill={C.time}>
          ◷
        </text>
        <text transform={translate(48, geo.track.y + 5)} fontSize={14} fontFamily={MONO} fontWeight={500} fill={sb.scrub ? C.time : C.text}>
          {"+" + formatClock(elapsed)}
        </text>
        <rect transform={translate(x0, geo.track.y - 1.5)} width={x1 - x0} height={3} rx={1.5} fill="#e6e2f6" />
        <line transform={translate(x0, geo.track.y)} x2={Math.max(0, knobX - x0)} stroke={C.time} strokeWidth={3} strokeLinecap="round" />
        <g>{markEls}</g>
      </g>
    );

    return (
      <g>
        <g id="dia" transform={translate(geo.ox, geo.oy) + scale(geo.s)}>
          <g>{panels}</g>
          <g>{linkEls}</g>
          <g>{tokenEls}</g>
          <g>{bubbleEls}</g>
        </g>
        {track}
        {knob}
      </g>
    );
  };
}

function wrap(text: string, max: number): string[] {
  const out: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && (line + " " + word).length > max) {
      out.push(line);
      line = word;
    } else line = line ? line + " " + word : word;
  }
  return line ? [...out, line] : out;
}

/**
 * Everything in the diagrams that never changes while you play: frames,
 * edges, event labels, state boxes. Drawn as plain SVG under Dragology's
 * canvas, so Dragology only has to track and blend what can move.
 */
export function StaticDiagram({ geo, scenario, focus }: { geo: Geo; scenario: Scenario; focus: string }) {
  const focusMachines = machinesOn(scenario, focus).map((m) => m.name);
  return (
    <svg width={geo.W} height={geo.H} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      <rect width={geo.W} height={geo.H} fill={C.paper} />
      <g transform={translate(geo.ox, geo.oy) + scale(geo.s)}>
        {geo.panels.map((p) => {
          const m = manifest(scenario, p.machine);
          const ghost = focusMachines.includes(p.machine) && startEvents(scenario, m).length > 0;
          return (
            <g key={p.machine} transform={translate(p.x, p.y)}>
              <rect transform={translate(0, HEAD)} width={p.w} height={p.h - HEAD} rx={14} fill={C.panel} stroke={C.frame} />
              <text transform={translate(2, 17)} fontSize={15} fontWeight={650} fill={C.text}>
                {p.head}
                <tspan dx={p.head ? 8 : 0} fontSize={11.5} fontWeight={400} fontFamily={MONO} fill={C.muted}>
                  {p.sub ?? ""}
                </tspan>
              </text>
              {p.layout.edges.map((e) => {
                const pts = e.points.map((q) => ({ x: q.x, y: q.y + p.top }));
                return (
                  <g key={e.id}>
                    <path d={roundedPath(pts)} fill="none" stroke={C.edge} strokeWidth={1.2} />
                    <path d={arrowHead(pts)} fill={C.edge} />
                  </g>
                );
              })}
              {Object.values(p.layout.nodes).map((n) =>
                n.start ? (
                  <circle key={n.kind} transform={translate(n.x + n.w / 2, n.y + p.top + n.h / 2)} r={ghost ? 0 : 5} fill={C.faint} />
                ) : (
                  <g key={n.kind} transform={translate(n.x, n.y + p.top)}>
                    <rect width={n.w} height={n.h} rx={10} fill={C.node} stroke={C.nodeLine} />
                    {n.final && <rect transform={translate(3.5, 3.5)} width={n.w - 7} height={n.h - 7} rx={7} fill="none" stroke={C.nodeLine} />}
                  </g>
                ),
              )}
              {p.layout.edges.map((e) => {
                if (!e.label) return null;
                const w = labelWidth(e.events.join(" · "));
                return (
                  <g key={e.id + "l"} transform={translate(e.label.x + e.label.w / 2 - w / 2, e.label.y + p.top)}>
                    <rect transform={translate(-3, -2)} width={w + 6} height={e.label.h + 4} rx={4} fill={C.panel} />
                    <text transform={translate(w / 2, 10.5)} textAnchor="middle" fontFamily={MONO} fontSize={9.5}>
                      {e.events.map((ev, i) => {
                        const timer = e.from !== "start" && senderOf(m, ev, e.from) === "timer";
                        const link = isLinkEvent(scenario, m, ev);
                        return (
                          <tspan key={ev} fill={timer ? C.time : link ? C.faint : C.muted} fontStyle={link ? "italic" : "normal"}>
                            {(i ? " · " : "") + ev}
                          </tspan>
                        );
                      })}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </g>
    </svg>
  );
}

function selHints(sb: SB) {
  const [rowId, machine] = splitToken(sb, sb.sel!);
  if (!rowId || !sb.world.rows[rowId]?.states[machine]) return undefined;
  return { tokenId: sb.sel!, machine, from: sb.world.rows[rowId].states[machine].kind, aim: undefined as string | undefined, targets: targetsFor(sb, rowId, machine) };
}

export function splitToken(sb: SB, tid: string): [string, string] {
  for (const r of Object.values(sb.world.rows)) for (const m of Object.keys(r.states)) if (tokenId(r._id, m) === tid) return [r._id, m];
  return ["", ""];
}

/** A plain function, not a component: Dragology reads the SVG elements it returns. */
function token(props: { tid: string; at: Placed; timing?: boolean; name: string; ring?: number; final?: boolean; ghost?: boolean; selected: boolean; dragged: boolean; emerge?: string; onDrag?: () => ReturnType<typeof tokenSpec>; onClick?: () => void }) {
  const { at, ghost, dragged } = props;
  const w = at.w;
  const hasRing = props.ring !== undefined;
  const compact = !!at.compact;
  const textX = hasRing && !compact ? -7.5 : 0;
  return (
    <g
      id={props.tid}
      transform={translate(at.x, at.y) + scale(dragged ? 1.08 : 1)}
      dragologyZIndex={dragged ? "/2" : 2}
      dragologyOnDrag={props.onDrag}
      dragologyEmergeFrom={props.emerge}
      onClick={props.onClick}
      style={{ cursor: props.onDrag ? (dragged ? "grabbing" : "grab") : "default" }}
    >
      <rect transform={translate(-w / 2 + 1, -11 + (dragged ? 5 : 2))} width={w - 2} height={22} rx={11} fill="#000" opacity={ghost ? 0 : dragged ? 0.16 : 0.07} />
      {/* The outline: while time is dragged it's the timer filling up; otherwise it marks the selected token. */}
      <rect transform={translate(-w / 2 - 3.5, -14.5)} width={w + 7} height={29} rx={14.5} fill="none" stroke={C.time} strokeOpacity={props.timing && hasRing ? 0.18 : 0} strokeWidth={2.4} />
      <rect transform={translate(-w / 2 - 3.5, -14.5)} width={w + 7} height={29} rx={14.5} fill="none" pathLength={1} strokeDasharray={props.timing && hasRing ? `${props.ring ?? 0} 1` : "1 0"} stroke={props.timing && hasRing ? C.time : C.ink} strokeWidth={props.timing && hasRing ? 2.4 : 1.2} strokeLinecap="round" opacity={props.timing && hasRing ? 1 : props.selected ? 0.32 : 0} />
      <rect transform={translate(-w / 2, -11)} width={w} height={22} rx={11} fill={ghost ? "#fff" : props.final ? "#6f6a64" : C.ink} stroke={ghost ? C.faint : C.ink} strokeWidth={ghost ? 1.2 : 0} strokeDasharray={ghost ? "3 2.5" : "0"} />
      <text transform={translate(textX, ghost ? 4.5 : 4)} textAnchor="middle" fontSize={ghost ? 15 : 11.5} fontWeight={ghost ? 400 : 550} fill={ghost ? C.muted : "#fff"}>
        {ghost ? props.name : compact ? props.name.slice(0, 1).toUpperCase() : (at.label ?? shortName(props.name))}
      </text>
      {/* The timer ring: inside a pill, or around a compact chip. */}
      <g transform={translate(compact ? 0 : w / 2 - 12, 0)} opacity={hasRing ? 1 : 0}>
        <circle r={compact ? 13 : 5.5} fill="none" stroke={compact ? C.time : "#fff"} strokeOpacity={compact ? 0.15 : 0.22} strokeWidth={2} />
        <path d={arc(props.ring ?? 0, compact ? 13 : 5.5)} fill="none" stroke={compact ? C.time : "#b9adff"} strokeWidth={2} strokeLinecap="round" />
      </g>
    </g>
  );
}
