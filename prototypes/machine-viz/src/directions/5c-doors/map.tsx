// The quiet map and its doors: plain React SVG under the Dragology layer.
// States are a dot and a name; arrows stay hidden until something asks for
// them (hovering a state, hovering or aiming a door, a step just taken, or
// "show all"). The loud thing is the doors around the active token: one per
// event it could take right now, open or shut.
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Scenario, World } from "../../model/types";
import { isLinkEvent, manifest, senderOf, stateOf } from "../../model/world";
import { arrowHead, roundedPath, type EdgeGeom, type Pt } from "./layout";
import { C, DOOR_H, MONO, dotOf, edgePts, labelAt, panelBox, panelOf, placeTokens, type Geo, type PanelGeo, type PlacedDoor } from "./geo";
import { arc } from "./scene";
import { linkSources, startEvents, timerProgress, type Hint, type Last, type SB, type SenderKind, type Tone } from "./sandbox";

export type RouteStep = { machine: string; event: string; kind: SenderKind; by: string };
export type Route = { machine: string; kind: string; steps: RouteStep[] | null; edges: { machine: string; from: string; to: string }[] };
export type Notice = { id: number; text: string; tone: Tone; x: number; y: number };
export type Trail = { id: number; last: Last };

// ---------- glyphs: who sends an event ----------

export function Glyph({ kind, p, color }: { kind: SenderKind; p?: number; color: string }) {
  const s = { fill: "none", stroke: color, strokeWidth: 1.3, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  if (kind === "person")
    return (
      <g {...s}>
        <circle cy={-2.4} r={2.3} />
        <path d="M-4.3,4.8 C-4.3,1.2 4.3,1.2 4.3,4.8" />
      </g>
    );
  if (kind === "server")
    return (
      <g {...s}>
        <rect x={-4.6} y={-4.6} width={9.2} height={4} rx={1.3} />
        <rect x={-4.6} y={0.8} width={9.2} height={4} rx={1.3} />
      </g>
    );
  if (kind === "link")
    return (
      <g {...s} transform="rotate(-45)">
        <rect x={-5.8} y={-2.3} width={7} height={4.6} rx={2.3} />
        <rect x={-1.2} y={-2.3} width={7} height={4.6} rx={2.3} />
      </g>
    );
  return (
    <g {...s}>
      <circle r={5} strokeOpacity={0.25} />
      <path d={arc(p ?? 0, 5)} />
    </g>
  );
}

// ---------- the static map: panels and every arrow, hidden ----------

const Base = memo(function Base({ geo, scenario, focus }: { geo: Geo; scenario: Scenario; focus: string }) {
  return (
    <g>
      {geo.panels.map((p) => {
        const box = panelBox(geo, p);
        const m = manifest(scenario, p.machine);
        const ghost = machineIsFocus(scenario, focus, p.machine) && startEvents(scenario, m).length > 0;
        const start = p.layout.nodes.start;
        return (
          <g key={p.machine}>
            <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={18} fill={C.panel} />
            <text x={box.x + 2} y={box.titleY + 15} fontSize={14} fontWeight={650} fill={C.text}>
              {p.head}
              <tspan dx={p.head ? 8 : 0} fontSize={11.5} fontWeight={400} fontFamily={MONO} fill={C.muted}>
                {p.sub ?? ""}
              </tspan>
            </text>
            {start && !ghost && <circle cx={geo.ox + (p.x + start.x + start.w / 2) * geo.s} cy={geo.oy + (p.y + p.top + start.y + start.h / 2) * geo.s} r={3.5} fill={C.faint} />}
            <g className="dr-edges">
              {p.layout.edges.map((e) => {
                const pts = edgePts(geo, p, e);
                const at = labelAt(geo, p, e);
                return (
                  <g key={e.id}>
                    <path d={roundedPath(pts)} fill="none" stroke={C.edge} strokeWidth={1.1} />
                    <path d={arrowHead(pts, 5)} fill={C.edge} />
                    {at && <EdgeLabel at={at} events={e.events} m={m} from={e.from} scenario={scenario} />}
                  </g>
                );
              })}
            </g>
          </g>
        );
      })}
    </g>
  );
});

function machineIsFocus(s: Scenario, focus: string, machine: string) {
  return s.manifests.some((m) => m.table === focus && m.name === machine);
}

function EdgeLabel({ at, events, m, from, scenario, tone }: { at: Pt; events: string[]; m: ReturnType<typeof manifest>; from: string; scenario: Scenario; tone?: "in" | "out" }) {
  const text = events.join(" · ");
  const w = text.length * 5.9 + 10;
  return (
    <g transform={`translate(${at.x},${at.y})`}>
      <rect x={-w / 2} y={-8} width={w} height={16} rx={tone ? 8 : 4} fill={tone === "in" ? "#fff" : C.panel} stroke={tone === "in" ? "#d9d4cc" : "none"} />
      <text y={3.4} textAnchor="middle" fontFamily={MONO} fontSize={9.5}>
        {events.map((ev, i) => {
          const timer = from !== "start" && senderOf(m, ev, from) === "timer";
          const link = isLinkEvent(scenario, m, ev);
          const fill = timer ? C.time : tone === "in" ? C.ink : link ? C.faint : C.muted;
          return (
            <tspan key={ev} fill={fill} fontStyle={link ? "italic" : "normal"}>
              {(i ? " · " : "") + ev}
            </tspan>
          );
        })}
      </text>
    </g>
  );
}

// ---------- quiet states ----------

function States(props: {
  geo: Geo;
  world: World;
  occupied: Map<string, number>;
  reach: Set<string>;
  aim?: { key: string; tone: Tone };
  hover?: { machine: string; kind: string };
  routeStates: Set<string>;
  onHover: (h?: { machine: string; kind: string }) => void;
  onClick: (machine: string, kind: string) => void;
}) {
  const { geo } = props;
  return (
    <g>
      {geo.panels.flatMap((p) => {
        const m = manifest(props.world, p.machine);
        return Object.values(p.layout.nodes)
          .filter((n) => !n.start)
          .map((n) => {
            const key = `${p.machine}:${n.kind}`;
            const at = dotOf(geo, p, n.kind)!;
            const occ = props.occupied.get(key);
            const aimed = props.aim?.key === key;
            const hovered = props.hover?.machine === p.machine && props.hover.kind === n.kind;
            const reach = props.reach.has(key);
            const onRoute = props.routeStates.has(key);
            const tone = aimed ? (props.aim!.tone === "ok" ? "ok" : props.aim!.tone === "guard" ? "no" : "far") : "";
            const cls = ["dr-state", occ !== undefined && "occ", reach && "reach", aimed && `aim ${tone}`, hovered && "hover", onRoute && "route", n.final && "final"].filter(Boolean).join(" ");
            const nameY = occ !== undefined ? 25 : 16;
            const timer = !!stateOf(m, n.kind)?.timers.length;
            return (
              <g key={key} className={cls} transform={`translate(${at.x},${at.y})`}>
                <circle className="dr-halo" r={13} />
                {n.final && <circle className="dr-ring" r={5} />}
                <circle className="dr-dot" r={n.final ? 2 : 4} />
                <text className="dr-name" textAnchor="middle" style={{ transform: `translateY(${nameY}px)` }}>
                  {n.kind}
                  {timer && <tspan className="dr-name-timer" dx={4}>◷</tspan>}
                </text>
                <rect
                  className="dr-hit"
                  x={-Math.max(26, n.kind.length * 3.6 + 8)}
                  y={-14}
                  width={Math.max(52, n.kind.length * 7.2 + 16)}
                  height={nameY + 22}
                  onMouseEnter={() => props.onHover({ machine: p.machine, kind: n.kind })}
                  onMouseLeave={() => props.onHover(undefined)}
                  onClick={() => props.onClick(p.machine, n.kind)}
                />
              </g>
            );
          });
      })}
    </g>
  );
}

// ---------- paths ----------

function edgeBetween(p: PanelGeo, from: string, to: string | null, event?: string): EdgeGeom | undefined {
  if (to === null) return p.layout.edges.find((e) => e.loop && e.from === from && (!event || e.events.includes(event)));
  return p.layout.edges.find((e) => !e.loop && e.from === from && e.to === to);
}

function polyLen(pts: Pt[]) {
  let L = 0;
  for (let i = 1; i < pts.length; i++) L += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  return L;
}

/** How far along the path the pointer has got, 0..1: the nearest point on it. */
function progressAlong(pts: Pt[], q: Pt): number {
  const L = polyLen(pts) || 1;
  let best = Infinity, at = 0, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((q.x - a.x) * dx + (q.y - a.y) * dy) / len2));
    const d = Math.hypot(a.x + dx * t - q.x, a.y + dy * t - q.y);
    if (d < best) {
      best = d;
      at = acc + t * Math.sqrt(len2);
    }
    acc += Math.sqrt(len2);
  }
  return at / L;
}

// ---------- doors ----------

type DoorState = { key: string; doors: PlacedDoor[]; center: Pt };

function DoorView(props: { d: PlacedDoor; center: Pt; index: number; delay: number; cls: string; ring?: number; onEnter?: () => void; onLeave?: () => void; onClick?: () => void }) {
  const { d, center } = props;
  const w = d.w;
  const left = -w / 2 + 12;
  const glyphColor = d.tone === "timer" ? C.time : d.tone === "guard" ? "#c9a49a" : d.kind === "link" ? C.faint : C.muted;
  const textX = left + 19;
  return (
    <g className={`dr-door t-${d.tone} k-${d.kind} ${props.cls}`} transform={`translate(${center.x},${center.y})`}>
      <g
        className="dr-door-in"
        style={{ ["--dx" as string]: `${d.x - center.x}px`, ["--dy" as string]: `${d.y - center.y}px`, animationDelay: `${props.delay + props.index * 38}ms` }}
        onMouseEnter={props.onEnter}
        onMouseLeave={props.onLeave}
        onClick={props.onClick}
      >
        <rect className="dr-door-bg" x={-w / 2} y={-DOOR_H / 2} width={w} height={DOOR_H} rx={DOOR_H / 2} />
        <g transform={`translate(${left + 6},0)`}>
          <Glyph kind={d.kind} p={props.ring} color={glyphColor} />
        </g>
        <text className="dr-door-ev" x={textX} y={4}>
          {d.event}
          {d.suffix && (
            <tspan className="dr-door-suffix" dx={6}>
              {d.suffix}
            </tspan>
          )}
        </text>
        {d.to === null && (
          // A loop: this door keeps the token where it is.
          <path className="dr-loop" transform={`translate(${w / 2 - 14},0)`} d="M3.2,-2.2 A3.6,3.6 0 1 0 3.6,1.4 M3.4,-4.6 L3.4,-2 L0.8,-2" />
        )}
        {d.tone === "guard" && <line className="dr-strike" x1={textX - 2} x2={textX + d.event.length * 6.95 + 2} y1={0.5} y2={0.5} />}
      </g>
    </g>
  );
}

export const doorId = (d: { tokenId: string; event: string }) => `${d.tokenId}|${d.event}`;

/** One token's doors. When the set changes, the old doors fold into the token and the new ones bloom out. */
function Doors(props: {
  doors: PlacedDoor[];
  doorKey: string;
  center?: Pt;
  world: World;
  firedEvent?: string;
  delay: number;
  aimId?: string;
  hoverId?: string;
  routeId?: string;
  dim: boolean;
  onHover: (ev?: string) => void;
  onClick: (d: PlacedDoor) => void;
}) {
  const [leaving, setLeaving] = useState<(DoorState & { fired?: string }) | null>(null);
  const prev = useRef<DoorState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const was = prev.current;
    if (was && was.key !== props.doorKey && was.doors.length) {
      setLeaving({ ...was, fired: props.firedEvent });
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setLeaving(null), 560);
    }
    prev.current = props.center ? { key: props.doorKey, doors: props.doors, center: props.center } : null;
  }, [props.doorKey, props.doors, props.center, props.firedEvent]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const ring = (d: PlacedDoor) => {
    if (d.kind !== "timer") return undefined;
    const row = props.world.rows[d.rowId];
    const t = row && timerProgress(props.world, row, d.machine);
    return t && t.event === d.event ? t.p : 0;
  };
  return (
    <g className={`dr-doors ${props.dim ? "dim" : ""}`}>
      {leaving &&
        leaving.doors.map((d, i) => (
          <DoorView key={`leave-${leaving.key}-${d.event}`} d={d} center={leaving.center} index={0} delay={i * 0} cls={leaving.fired === d.event ? "fired" : "leaving"} />
        ))}
      {props.center &&
        props.doors.map((d, i) => {
          const id = doorId(d);
          const cls = [props.aimId === id && "aim", props.hoverId === id && "hover", props.routeId === id && "route"].filter(Boolean).join(" ");
          return (
            <DoorView
              key={`${props.doorKey}-${d.event}`}
              d={d}
              center={props.center!}
              index={i}
              delay={props.delay}
              cls={cls}
              ring={ring(d)}
              onEnter={() => props.onHover(id)}
              onLeave={() => props.onHover(undefined)}
              onClick={() => props.onClick(d)}
            />
          );
        })}
    </g>
  );
}

// ---------- bubbles ----------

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

function Bubble({ x, y, text, tone, below, W }: { x: number; y: number; text: string; tone: Tone; below?: boolean; W: number }) {
  const lines = wrap(text, 40);
  const w = Math.ceil(Math.max(...lines.map((l) => l.length * (/[A-Z_]{4}/.test(l) ? 6.6 : 6))) + 26);
  const h = lines.length * 15 + 11;
  const cx = Math.max(w / 2 + 8, Math.min(W - w / 2 - 8, x));
  const top = below ? y : y - h;
  const color = tone === "timer" ? C.time : tone === "sender" ? C.muted : C.no;
  return (
    <g className="dr-bubble" transform={`translate(${cx - w / 2},${top})`}>
      <rect width={w} height={h} rx={Math.min(12, h / 2)} fill="#fff" stroke={color} strokeOpacity={0.55} />
      {lines.map((l, i) => (
        <text key={i} x={13} y={16.5 + i * 15} fontSize={11.5} fill={color}>
          {l}
        </text>
      ))}
    </g>
  );
}

// ---------- the route chip under a hovered state ----------

/** How wide the route chip will be, so it can be placed before it's drawn. */
function chipWidth(route: Route): number {
  if (!route.steps) return 110;
  return route.steps.reduce((a, s) => a + Math.ceil((s.machine !== route.machine ? `${s.machine} ${s.event}` : s.event).length * 6.1 + 30), 0) + 16 * (route.steps.length - 1) + 12;
}

function RouteChip({ at, route, here }: { at: Pt; route: Route; here: boolean }) {
  if (here) return null;
  if (!route.steps)
    return (
      <g className="dr-chip" transform={`translate(${at.x},${at.y})`}>
        <text textAnchor="middle" fontSize={11} fill={C.faint}>
          no way from here
        </text>
      </g>
    );
  const items = route.steps.map((s) => {
    const label = s.machine !== route.machine ? `${s.machine} ${s.event}` : s.event;
    return { s, label, w: Math.ceil(label.length * 6.1 + 30) };
  });
  const gap = 16;
  const total = items.reduce((a, b) => a + b.w, 0) + gap * (items.length - 1) + 12;
  let x = -total / 2 + 6;
  const els: ReactNode[] = [];
  items.forEach((it, i) => {
    const color = it.s.kind === "timer" ? C.time : C.ink;
    els.push(
      <g key={i} transform={`translate(${x},0)`}>
        <rect y={-10} width={it.w} height={20} rx={10} fill="#fff" stroke={it.s.kind === "timer" ? "#d9d3f5" : "#d9d4cc"} />
        <g transform="translate(11,0) scale(0.85)">
          <Glyph kind={it.s.kind} p={1} color={it.s.kind === "timer" ? C.time : C.muted} />
        </g>
        <text x={22} y={3.6} fontFamily={MONO} fontSize={10.5} fill={color}>
          {it.s.machine !== route.machine && <tspan fill={C.muted}>{it.s.machine} </tspan>}
          {it.s.event}
        </text>
      </g>,
    );
    x += it.w;
    if (i < items.length - 1) {
      els.push(<path key={`a${i}`} d={`M${x + 4},0 L${x + gap - 4},0 M${x + gap - 7},-3 L${x + gap - 4},0 L${x + gap - 7},3`} fill="none" stroke={C.muted} strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" />);
      x += gap;
    }
  });
  return (
    <g className="dr-chip" transform={`translate(${at.x},${at.y})`}>
      <rect className="dr-chip-bg" x={-total / 2} y={-15} width={total} height={30} rx={15} />
      {els}
    </g>
  );
}

// ---------- the whole layer ----------

/** A token's open doors: `key` changes whenever the token takes a step, so the set re-blooms. */
export type DoorSet = { tid: string; key: string; center?: Pt; doors: PlacedDoor[]; fired?: string };

export type MapProps = {
  geo: Geo;
  scenario: Scenario;
  focus: string;
  /** The world the map shows: the committed one, or the time lever's preview. */
  world: World;
  sb: SB;
  doorSets: DoorSet[];
  bloomDelay: number;
  hint?: Hint;
  dragging: boolean;
  hoverState?: { machine: string; kind: string };
  onHoverState: (h?: { machine: string; kind: string }) => void;
  onClickState: (machine: string, kind: string) => void;
  hoverDoor?: string;
  onHoverDoor: (ev?: string) => void;
  onClickDoor: (d: PlacedDoor) => void;
  route?: Route;
  trail?: Trail;
  notice?: Notice;
  showAll: boolean;
};

export function DoorMap(props: MapProps) {
  const { geo, world, hint } = props;
  const doors = props.doorSets.flatMap((x) => x.doors);
  const svg = useRef<SVGSVGElement>(null);
  const [pointer, setPointer] = useState<Pt | undefined>();
  useEffect(() => {
    if (!props.dragging) {
      setPointer(undefined);
      return;
    }
    let raf = 0;
    const move = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const r = svg.current?.getBoundingClientRect();
        if (r) setPointer({ x: e.clientX - r.left, y: e.clientY - r.top });
      });
    };
    document.addEventListener("pointermove", move);
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointermove", move);
    };
  }, [props.dragging]);

  const placed = placeTokens({ ...props.sb, world, pose: undefined }, world, geo);
  const occupied = new Map<string, number>();
  for (const r of Object.values(world.rows)) for (const [m, st] of Object.entries(r.states)) occupied.set(`${m}:${st.kind}`, (occupied.get(`${m}:${st.kind}`) ?? 0) + 1);
  const reach = new Set(doors.filter((d) => d.tone === "ok" && d.to).map((d) => `${d.machine}:${d.to}`));

  // What a door is pointing at: the aimed one mid-drag, else the hovered one.
  const aimDoor = hint?.aim ? doors.find((d) => d.tokenId === hint.tokenId && d.event === hint.event) : undefined;
  const hoverDoor = !props.dragging && props.hoverDoor ? doors.find((d) => doorId(d) === props.hoverDoor) : undefined;
  const focusDoor = aimDoor ?? hoverDoor;
  const aimState = focusDoor?.to ? { key: `${focusDoor.machine}:${focusDoor.to}`, tone: focusDoor.tone } : undefined;

  // The path a door leads along. Mid-drag it draws as far as the pointer has got.
  let doorPath: ReactNode = null;
  if (focusDoor && focusDoor.to && !props.hoverState) {
    const p = panelOf(geo, focusDoor.machine);
    const e = p && edgeBetween(p, focusDoor.from, focusDoor.to);
    if (p && e) {
      const pts = edgePts(geo, p, e);
      const full = !aimDoor || hint?.aim?.startsWith("state-");
      const prog = full ? 1 : pointer ? Math.max(0.1, progressAlong(pts, pointer)) : 0.1;
      const ok = focusDoor.tone === "ok";
      const cls = ok ? "ok" : focusDoor.tone === "guard" ? "no" : focusDoor.tone === "timer" ? "time" : "far";
      doorPath = (
        <g className={`dr-door-path ${cls} ${aimDoor ? "live" : "hover"}`} key={`${focusDoor.event}-${aimDoor ? "a" : "h"}`}>
          <path d={roundedPath(pts)} pathLength={1} strokeDasharray={ok ? `${prog} 1` : "0.012 0.012"} />
          <path className="dr-door-path-head" d={arrowHead(pts, 6)} opacity={prog > 0.97 ? 1 : 0} />
        </g>
      );
    }
  }

  // ---------- hovering a state: its arrows in and out ----------
  let reveal: ReactNode = null;
  let chip: ReactNode = null;
  const routeStates = new Set<string>();
  if (props.hoverState && !props.dragging) {
    const { machine, kind } = props.hoverState;
    const p = panelOf(geo, machine)!;
    const m = manifest(world, machine);
    const ins = p.layout.edges.filter((e) => e.to === kind && e.from !== kind);
    const outs = p.layout.edges.filter((e) => e.from === kind);
    const routeEdges = new Set((props.route?.edges ?? []).map((x) => `${x.machine}:${x.from}>${x.to}`));
    reveal = (
      <g className="dr-reveal" key={`${machine}:${kind}`}>
        {[...outs.map((e) => ({ e, dir: "out" as const })), ...ins.map((e) => ({ e, dir: "in" as const }))].map(({ e, dir }, i) => {
          const pts = edgePts(geo, p, e);
          const at = labelAt(geo, p, e);
          const onRoute = routeEdges.has(`${machine}:${e.from}>${e.to}`);
          return (
            <g key={e.id} className={`dr-rv ${dir} ${onRoute ? "route" : ""}`} style={{ animationDelay: `${i * 28}ms` }}>
              <path className="dr-rv-line" d={roundedPath(pts)} />
              <path className="dr-rv-head" d={arrowHead(pts, 6)} />
              {at && <EdgeLabel at={at} events={e.events} m={m} from={e.from} scenario={props.scenario} tone={dir} />}
            </g>
          );
        })}
      </g>
    );
    if (props.route && props.route.machine === machine && props.route.kind === kind) {
      for (const x of props.route.edges) routeStates.add(`${x.machine}:${x.to}`);
      const at = dotOf(geo, p, kind)!;
      const here = Object.values(world.rows).some((r) => r.states[machine]?.kind === kind && props.route!.steps?.length === 0);
      const nameBelow = occupied.has(`${machine}:${kind}`) ? 25 : 16;
      // Below the name, above the dot, or to either side: whichever covers the fewest revealed labels and lines.
      const cw = chipWidth(props.route);
      const spots: Pt[] = [
        { x: at.x, y: at.y + nameBelow + 26 },
        { x: at.x, y: at.y - 30 },
        { x: at.x + cw / 2 + 44, y: at.y + 4 },
        { x: at.x - cw / 2 - 44, y: at.y + 4 },
      ];
      const marks = [...ins, ...outs].flatMap((e) => {
        const pts = edgePts(geo, p, e);
        const out: Pt[] = [];
        for (let i = 1; i < pts.length; i++) for (let t = 0; t <= 1; t += 0.1) out.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t });
        const l = labelAt(geo, p, e);
        if (l) for (let k = 0; k < 6; k++) out.push(l);
        return out;
      });
      const cost = (q: Pt) =>
        marks.filter((m) => Math.abs(m.x - q.x) < cw / 2 + 6 && Math.abs(m.y - q.y) < 19).length + (q.x - cw / 2 < 8 || q.x + cw / 2 > geo.W - 8 ? 100 : 0);
      const best = spots.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      chip = <RouteChip at={best} route={props.route} here={here} />;
    }
  }

  // ---------- just happened: the path each moved token took, and loops pulse ----------
  const trailEls: ReactNode[] = [];
  if (props.trail && props.trail.last.kind !== "refused" && props.trail.last.kind !== "none") {
    const lines = props.trail.last.lines;
    lines.forEach((l, i) => {
      const p = panelOf(geo, l.machine);
      if (!p) return;
      if (l.from === l.to) {
        const at = placed.get(`tk-${l.rowId}-${l.machine}`);
        if (at) trailEls.push(<rect key={`p${i}`} className="dr-pulse" x={at.x - at.w / 2 - 4} y={at.y - 15} width={at.w + 8} height={30} rx={15} style={{ animationDelay: `${i * 120}ms` }} />);
        return;
      }
      const e = edgeBetween(p, l.from, l.to);
      if (!e) return;
      const pts = edgePts(geo, p, e);
      trailEls.push(
        <g key={`t${i}`} className={`dr-trail ${props.trail!.last.kind === "time" ? "time" : ""}`} style={{ animationDelay: `${i * 140}ms` }}>
          <path d={roundedPath(pts)} pathLength={1} style={{ animationDelay: `${i * 140}ms` }} />
        </g>,
      );
    });
  }

  // ---------- who sends a link door's event: ring their tokens ----------
  const senderRings: ReactNode[] = [];
  if (focusDoor?.kind === "link") {
    for (const r of Object.values(world.rows)) {
      const st = r.states[focusDoor.by];
      if (!st || stateOf(manifest(world, focusDoor.by), st.kind)?.final) continue;
      const at = placed.get(`tk-${r._id}-${focusDoor.by}`);
      if (!at) continue;
      senderRings.push(<rect key={r._id} className="dr-sender-ring" x={at.x - at.w / 2 - 6} y={at.y - 17} width={at.w + 12} height={34} rx={17} />);
      senderRings.push(<path key={r._id + "t"} className="dr-sender-thread" d={`M${focusDoor.x},${focusDoor.y} L${at.x},${at.y}`} />);
      // The door over there that sends this one in.
      const sources = linkSources(props.scenario, focusDoor.machine, focusDoor.event).filter((x) => x.machine === focusDoor.by);
      sources.forEach((src, i) => {
        const w = src.event.length * 6.95 + 22;
        senderRings.push(
          <g key={`${r._id}-${src.event}`} className="dr-source" transform={`translate(${at.x + at.w / 2 + 12},${at.y - 11 + i * 26})`}>
            <rect width={w} height={22} rx={11} />
            <text x={11} y={15}>{src.event}</text>
          </g>,
        );
      });
    }
  }

  // ---------- why a door is shut ----------
  let bubble: ReactNode = null;
  const why = aimDoor && aimDoor.tone !== "ok" ? aimDoor : hoverDoor && hoverDoor.tone !== "ok" ? hoverDoor : undefined;
  if (why?.reason) bubble = <Bubble x={why.x} y={why.y - DOOR_H / 2 - 8} text={why.reason} tone={why.tone} W={geo.W} />;
  else if (hint?.aim?.startsWith("state-") && hint.tone && hint.tone !== "ok" && hint.reason) {
    const p = panelOf(geo, hint.machine);
    const at = p && hint.to ? dotOf(geo, p, hint.to) : undefined;
    if (at) bubble = <Bubble x={at.x} y={at.y - 24} text={hint.reason} tone={hint.tone} W={geo.W} />;
  }
  const notice = props.notice && <Bubble key={props.notice.id} x={props.notice.x} y={props.notice.y - 22} text={props.notice.text} tone={props.notice.tone} W={geo.W} />;

  const first = props.route?.steps?.[0];
  const routeDoor = first && doors.find((d) => d.machine === first.machine && d.event === first.event);

  return (
    <svg ref={svg} className={`dr-map ${props.showAll ? "all" : ""} ${props.hoverState && !props.dragging ? "hovering" : ""}`} width={geo.W} height={geo.H}>
      <rect width={geo.W} height={geo.H} fill={C.paper} />
      <Base geo={geo} scenario={props.scenario} focus={props.focus} />
      <g className="dr-trails">{trailEls}</g>
      {reveal}
      {doorPath}
      <g className="dr-senders">{senderRings}</g>
      <States geo={geo} world={world} occupied={occupied} reach={reach} aim={aimState} hover={props.hoverState} routeStates={routeStates} onHover={props.onHoverState} onClick={props.onClickState} />
      {props.doorSets.map((set) => (
        <Doors
          key={set.tid}
          doors={set.doors}
          doorKey={set.key}
          center={set.center}
          world={world}
          firedEvent={set.fired}
          delay={props.bloomDelay}
          aimId={aimDoor && doorId(aimDoor)}
          hoverId={hoverDoor && doorId(hoverDoor)}
          routeId={props.hoverState && routeDoor ? doorId(routeDoor) : undefined}
          dim={!!props.hoverState && !props.dragging}
          onHover={props.onHoverDoor}
          onClick={props.onClickDoor}
        />
      ))}
      {chip}
      {bubble}
      {notice}
    </svg>
  );
}
