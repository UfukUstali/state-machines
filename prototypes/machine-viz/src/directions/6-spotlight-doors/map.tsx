// The map under the tokens: plain React SVG, drawn at the spotlight's
// strengths with CSS transitions on opacity and stroke, so when the token
// moves the light glides after it and hover reveals fade in without touching
// Dragology. The loud thing on it is the doors around the active token: one
// per event it could take right now, open or shut. An event's name appears
// once, on its door; the arrow behind it stays a faint, nameless guide.
import { memo, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Scenario, World } from "../../model/types";
import { isLinkEvent, manifest, senderOf, stateOf } from "../../model/world";
import { arrowHead, labelWidth, roundedPath, type EdgeGeom, type Pt } from "./layout";
import { C, DOOR_H, MONO, center, edgePts, nameY, nodeRect, panelBox, panelOf, toScreen, toneInk, type Geo, type PanelGeo, type PlacedDoor, type Placed } from "./geo";
import type { EdgeLook, Looks, NodeLook } from "./looks";
import { arc } from "./scene";
import { linkSources, startEvents, timerProgress, type Hint, type Last, type SenderKind, type Tone } from "./sandbox";

export type RouteStep = { machine: string; event: string; kind: SenderKind; by: string; tokenId?: string };
export type Route = { machine: string; kind: string; steps: RouteStep[] | null };
/** `door`: the refused door's id, so the notice can sit beside it. */
export type Notice = { id: number; text: string; tone: Tone; x: number; y: number; door?: string };
export type Trail = { id: number; last: Last };
/** A token's open doors: `key` changes whenever the token takes a step, so the set re-blooms. */
export type DoorSet = { tid: string; key: string; center?: Pt; doors: PlacedDoor[]; fired?: string };

export const doorId = (d: { tokenId: string; event: string }) => `${d.tokenId}|${d.event}`;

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

// ---------- the ground: panels and their headings ----------

const Ground = memo(function Ground({ geo, scenario, focus }: { geo: Geo; scenario: Scenario; focus: string }) {
  return (
    <g>
      {geo.panels.map((p) => {
        const box = panelBox(geo, p);
        const m = manifest(scenario, p.machine);
        const ghost = scenario.manifests.some((x) => x.table === focus && x.name === p.machine) && startEvents(scenario, m).length > 0;
        const start = p.layout.nodes.start;
        const sc = start && toScreen(geo, p, { x: start.x + start.w / 2, y: start.y + start.h / 2 });
        return (
          <g key={p.machine}>
            <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={16} fill={C.panel} stroke={C.frame} />
            <text x={box.x + 2} y={box.titleY + 18} fontSize={14.5} fontWeight={650} fill={C.text}>
              {p.head}
              <tspan dx={p.head ? 8 : 0} fontSize={11.5} fontWeight={400} fontFamily={MONO} fill={C.muted}>
                {p.sub ?? ""}
              </tspan>
            </text>
            {sc && !ghost && <circle cx={sc.x} cy={sc.y} r={4.5} fill={C.faint} />}
          </g>
        );
      })}
    </g>
  );
});

// ---------- arrows ----------

function edgeStroke(l: EdgeLook): { color: string; width: number; dash: string } {
  if (l.role === "next") {
    const t = l.tone ?? "ok";
    return { color: t === "ok" ? "#4a4540" : toneInk[t], width: 1.25, dash: t === "ok" ? "none" : t === "timer" ? "1.5 3" : "4 3" };
  }
  if (l.role === "arrived") return { color: C.warm, width: 1.5, dash: "none" };
  if (l.role === "in") return { color: C.inward, width: 1.5, dash: "none" };
  if (l.role === "out" || l.role === "hovered") return { color: C.ink, width: l.role === "hovered" ? 1.9 : 1.4, dash: "none" };
  // The dots carry a route; the line under them steps back.
  if (l.role === "route") return { color: C.muted, width: 1, dash: "none" };
  return { color: C.ink, width: 1.1, dash: "none" };
}

function labelInk(l: EdgeLook): string {
  if (l.role === "in") return C.inward;
  if (l.role === "plain") return C.muted;
  return C.ink;
}

function Panel({ geo, p, scenario, look }: { geo: Geo; p: PanelGeo; scenario: Scenario; look?: Looks[string] }) {
  if (!look) return null;
  const m = manifest(scenario, p.machine);
  const fs = Math.max(11, Math.min(12.5, 12.5 * geo.s));
  // Lit arrows draw last, so they cross over the ghosts.
  const order = [...p.layout.edges].sort((a, b) => (look.edges[a.id]?.o ?? 0) - (look.edges[b.id]?.o ?? 0));
  return (
    <g>
      {/* Where the token has been: warm and faint, the last step a little stronger. */}
      {p.layout.edges.map((e) => {
        const l = look.edges[e.id];
        return (
          <path
            key={`tr-${e.id}`}
            className="sd-f"
            d={roundedPath(edgePts(geo, p, e))}
            fill="none"
            stroke={C.warm}
            strokeWidth={5}
            strokeLinecap="round"
            strokeLinejoin="round"
            style={{ opacity: l?.trail === 2 ? 0.4 : l?.trail === 1 ? 0.2 : 0 }}
          />
        );
      })}
      {order.map((e) => {
        const l = look.edges[e.id];
        const s = edgeStroke(l);
        const pts = edgePts(geo, p, e);
        return (
          <g key={e.id} className="sd-f" style={{ opacity: l.o }}>
            <path className="sd-s" d={roundedPath(pts)} fill="none" style={{ stroke: s.color, strokeWidth: s.width }} strokeDasharray={s.dash} />
            <path className="sd-s" d={arrowHead(pts, 5.5)} style={{ fill: s.color }} />
            {/* The hovered route: a dotted walk over the arrows. */}
            <path d={roundedPath(pts)} fill="none" stroke={C.ink} strokeWidth={3} strokeLinecap="round" strokeDasharray="0.1 5.5" style={{ opacity: l.role === "route" ? 0.85 : 0, transition: "opacity .25s" }} />
          </g>
        );
      })}

      {Object.values(p.layout.nodes).map((n) => {
        if (n.start) return null;
        const l = look.nodes[n.kind] as NodeLook;
        const r = nodeRect(geo, p, n.kind)!;
        const timers = stateOf(m, n.kind)?.timers ?? [];
        const aimed = l.aimed;
        const aimInk = aimed ? (aimed === "ok" ? C.ok : toneInk[aimed]) : C.ink;
        const ny = nameY(geo, r, l.occupied) - r.y;
        return (
          <g key={n.kind} transform={`translate(${r.x},${r.y})`} data-st={`${p.machine}:${n.kind}`}>
            <g className="sd-f" style={{ opacity: l.o }}>
              <rect
                className="sd-s"
                width={r.w}
                height={r.h}
                rx={10}
                style={{
                  fill: aimed === "ok" ? C.okSoft : aimed ? (aimed === "timer" ? C.timeSoft : aimed === "sender" ? "#f3f1ed" : C.noSoft) : l.current ? "#fff" : C.node,
                  stroke: aimed ? aimInk : l.current ? "#8b857d" : l.hovered ? C.ink : C.nodeLine,
                  strokeWidth: aimed || l.current || l.hovered ? 1.4 : 1,
                }}
                strokeDasharray={aimed && aimed !== "ok" ? "4 3" : undefined}
              />
              {n.final && <rect x={3.5} y={3.5} width={r.w - 7} height={r.h - 7} rx={7} fill="none" stroke={C.nodeLine} />}
            </g>
            <g className="sd-nm" style={{ transform: `translate(${r.w / 2}px, ${ny}px)`, opacity: l.silhouette || l.o === 0 ? 0 : Math.min(1, l.o + 0.22) }}>
              <text textAnchor="middle" fontSize={fs} fontWeight={l.current || l.hovered || aimed ? 620 : 520} fill={aimed && aimed !== "ok" ? toneInk[aimed] : aimed === "ok" ? "#1f6b4b" : n.final ? C.muted : C.text}>
                {n.kind}
              </text>
              {timers.length > 0 && (
                <text x={n.kind.length * fs * 0.29 + 9} textAnchor="middle" fontSize={fs - 1.5} fill={C.time} opacity={0.9}>
                  ◷
                </text>
              )}
            </g>
          </g>
        );
      })}

      {order.map((e) => {
        const l = look.edges[e.id];
        if (!e.label || !l.label) return null;
        const at = toScreen(geo, p, { x: e.label.x + e.label.w / 2, y: e.label.y + e.label.h / 2 });
        return <EdgeLabel key={`lb-${e.id}`} at={at} e={e} m={m} scenario={scenario} ink={labelInk(l)} strong={l.role !== "plain"} />;
      })}
    </g>
  );
}

function EdgeLabel({ at, e, m, scenario, ink, strong }: { at: Pt; e: EdgeGeom; m: ReturnType<typeof manifest>; scenario: Scenario; ink: string; strong: boolean }) {
  const text = e.events.join(" · ");
  const w = labelWidth(text);
  return (
    <g className="sd-label" transform={`translate(${at.x},${at.y})`}>
      <rect x={-w / 2 - 2} y={-8} width={w + 4} height={16} rx={4} fill={C.panel} fillOpacity={0.92} />
      <text y={3.4} textAnchor="middle" fontFamily={MONO} fontSize={9.5} fontWeight={strong ? 550 : 400}>
        {e.events.map((ev, i) => {
          const timer = e.from !== "start" && senderOf(m, ev, e.from) === "timer";
          const link = isLinkEvent(scenario, m, ev);
          return (
            <tspan key={ev} fill={timer ? C.time : ink} fontStyle={link ? "italic" : "normal"}>
              {(i ? " · " : "") + ev}
            </tspan>
          );
        })}
      </text>
    </g>
  );
}

// ---------- paths ----------

export function edgeFor(p: PanelGeo, from: string, to: string | null, event?: string): EdgeGeom | undefined {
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

function DoorView(props: { d: PlacedDoor; center: Pt; index: number; delay: number; cls: string; ring?: number }) {
  const { d, center } = props;
  const w = d.w;
  const left = -w / 2 + 12;
  const glyphColor = d.tone === "timer" ? C.time : d.tone === "guard" || d.tone === "order" ? "#c9a49a" : d.kind === "link" ? C.faint : C.muted;
  const textX = left + 19;
  return (
    <g className={`sd-door t-${d.tone} k-${d.kind} ${props.cls}`} transform={`translate(${center.x},${center.y})`}>
      <g className="sd-door-in" style={{ ["--dx" as string]: `${d.x - center.x}px`, ["--dy" as string]: `${d.y - center.y}px`, animationDelay: `${props.delay + props.index * 38}ms` }}>
        <rect className="sd-door-bg" x={-w / 2} y={-DOOR_H / 2} width={w} height={DOOR_H} rx={DOOR_H / 2} />
        <g transform={`translate(${left + 6},0)`}>
          <Glyph kind={d.kind} p={props.ring} color={glyphColor} />
        </g>
        <text className="sd-door-ev" x={textX} y={4}>
          {d.event}
          {d.suffix && (
            <tspan className="sd-door-suffix" dx={6}>
              {d.suffix}
            </tspan>
          )}
        </text>
        {d.to === null && (
          // Stay-put: this door keeps the token where it is.
          <path className="sd-loop" transform={`translate(${w / 2 - 14},0)`} d="M3.2,-2.2 A3.6,3.6 0 1 0 3.6,1.4 M3.4,-4.6 L3.4,-2 L0.8,-2" />
        )}
        {(d.tone === "guard" || d.tone === "order") && <line className="sd-strike" x1={textX - 2} x2={textX + d.event.length * 6.95 + 2} y1={0.5} y2={0.5} />}
      </g>
    </g>
  );
}

/** One token's doors. When the set changes, the old doors fold into the token and the new ones bloom out. */
function Doors(props: { set: DoorSet; world: World; delay: number; aimId?: string; hoverId?: string; routeId?: string; sources: Set<string>; dim: boolean; hidden: boolean }) {
  const { set } = props;
  const [leaving, setLeaving] = useState<(DoorState & { fired?: string }) | null>(null);
  const prev = useRef<DoorState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  useLayoutEffect(() => {
    const was = prev.current;
    if (was && was.key !== set.key && was.doors.length) {
      setLeaving({ ...was, fired: set.fired });
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setLeaving(null), 560);
    }
    prev.current = set.center ? { key: set.key, doors: set.doors, center: set.center } : null;
  }, [set.key, set.doors, set.center, set.fired]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const ring = (d: PlacedDoor) => {
    if (d.kind !== "timer") return undefined;
    const row = props.world.rows[d.rowId];
    const t = row && timerProgress(props.world, row, d.machine);
    return t && t.event === d.event ? t.p : 0;
  };
  return (
    <g className={`sd-doors ${props.dim ? "dim" : ""} ${props.hidden ? "hidden" : ""}`}>
      {leaving && leaving.doors.map((d) => <DoorView key={`leave-${leaving.key}-${d.event}`} d={d} center={leaving.center} index={0} delay={0} cls={leaving.fired === d.event ? "fired" : "leaving"} />)}
      {set.center &&
        set.doors.map((d, i) => {
          const id = doorId(d);
          const cls = [props.aimId === id && "aim", props.hoverId === id && "hover", props.routeId === id && "route", props.sources.has(id) && "source"].filter(Boolean).join(" ");
          return <DoorView key={`${set.key}-${d.event}`} d={d} center={set.center!} index={i} delay={props.delay} cls={cls} ring={ring(d)} />;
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

function bubbleSize(text: string) {
  const lines = wrap(text, 40);
  return { lines, w: Math.ceil(Math.max(...lines.map((l) => l.length * (/[A-Z_]{4}/.test(l) ? 6.6 : 6))) + 26), h: lines.length * 15 + 11 };
}

/** `x`, `y`: the bottom centre of the bubble, unless `at` places its top-left corner. */
function Bubble({ x, y, text, tone, W, at }: { x: number; y: number; text: string; tone: Tone; W: number; at?: Pt }) {
  const { lines, w, h } = bubbleSize(text);
  const left = at ? at.x : Math.max(8, Math.min(W - w - 8, x - w / 2));
  const top = at ? at.y : Math.max(6, y - h);
  const color = tone === "timer" ? C.time : tone === "sender" ? C.muted : C.no;
  return (
    <g className="sd-bubble" transform={`translate(${left},${top})`}>
      <rect width={w} height={h} rx={Math.min(12, h / 2)} fill="#fff" stroke={color} strokeOpacity={0.55} />
      {lines.map((l, i) => (
        <text key={i} x={13} y={16.5 + i * 15} fontSize={11.5} fill={color}>
          {l}
        </text>
      ))}
    </g>
  );
}

/**
 * Beside a door, where it covers least: off the line the door leads along,
 * clear of the other doors and the token's home.
 */
function besideDoor(geo: Geo, d: PlacedDoor, from: Pt, w: number, h: number, avoid: { x: number; y: number; w: number; h: number }[]): Pt {
  const to = d.dest ?? d;
  const ax = to.x - (d.dest ? d.x : from.x), ay = to.y - (d.dest ? d.y : from.y);
  const vertical = Math.abs(ay) >= Math.abs(ax);
  const spots = [
    { x: d.x + d.w / 2 + 8, y: d.y - h / 2, pref: vertical ? 0 : 3 },
    { x: d.x - d.w / 2 - 8 - w, y: d.y - h / 2, pref: vertical ? 0.5 : 3 },
    { x: d.x - w / 2, y: d.y - 13 - 8 - h, pref: vertical ? 2 : 0 },
    { x: d.x - w / 2, y: d.y + 13 + 8, pref: vertical ? 2 : 0.5 },
  ].map((q) => ({ ...q, x: Math.max(8, Math.min(geo.W - w - 8, q.x)), y: Math.max(6, Math.min(geo.H - 80 - h, q.y)) }));
  const hit = (q: Pt, a: { x: number; y: number; w: number; h: number }) => Math.max(0, Math.min(q.x + w, a.x + a.w / 2) - Math.max(q.x, a.x - a.w / 2)) * Math.max(0, Math.min(q.y + h, a.y + a.h / 2) - Math.max(q.y, a.y - a.h / 2));
  const cost = (q: (typeof spots)[number]) => avoid.reduce((a, o) => a + hit(q, o), 0) / 100 + q.pref + hit(q, { x: d.x, y: d.y, w: d.w, h: DOOR_H }) / 10;
  return spots.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

// ---------- the route chip under a hovered state ----------

const stepLabel = (route: Route, s: RouteStep) => (s.machine !== route.machine ? `${s.machine} ${s.event}` : s.event);
const stepWidth = (label: string) => Math.ceil(label.length * 6.1 + 30);

function chipWidth(route: Route): number {
  if (!route.steps) return 120;
  return route.steps.reduce((a, s) => a + stepWidth(stepLabel(route, s)), 0) + 16 * (route.steps.length - 1) + 12;
}

function RouteChip({ at, route }: { at: Pt; route: Route }) {
  if (!route.steps)
    return (
      <g className="sd-chip" transform={`translate(${at.x},${at.y})`}>
        <rect className="sd-chip-bg" x={-60} y={-13} width={120} height={26} rx={13} />
        <text textAnchor="middle" y={4} fontSize={11.5} fill={C.muted}>
          no way from here
        </text>
      </g>
    );
  const gap = 16;
  const total = chipWidth(route);
  let x = -total / 2 + 6;
  const els: ReactNode[] = [];
  route.steps.forEach((s, i) => {
    const label = stepLabel(route, s);
    const w = stepWidth(label);
    const timer = s.kind === "timer";
    els.push(
      <g key={i} transform={`translate(${x},0)`}>
        <rect y={-10} width={w} height={20} rx={10} fill="#fff" stroke={timer ? "#d9d3f5" : i === 0 ? C.ink : "#d9d4cc"} strokeWidth={i === 0 ? 1.3 : 1} />
        <g transform="translate(11,0) scale(0.85)">
          <Glyph kind={s.kind} p={1} color={timer ? C.time : C.muted} />
        </g>
        <text x={22} y={3.6} fontFamily={MONO} fontSize={10.5} fill={timer ? C.time : C.ink}>
          {s.machine !== route.machine && <tspan fill={C.muted}>{s.machine} </tspan>}
          {s.event}
        </text>
      </g>,
    );
    x += w;
    if (i < route.steps!.length - 1) {
      els.push(<path key={`a${i}`} d={`M${x + 4},0 L${x + gap - 4},0 M${x + gap - 7},-3 L${x + gap - 4},0 L${x + gap - 7},3`} fill="none" stroke={C.muted} strokeWidth={1.1} strokeLinecap="round" strokeLinejoin="round" />);
      x += gap;
    }
  });
  return (
    <g className="sd-chip" transform={`translate(${at.x},${at.y})`}>
      <rect className="sd-chip-bg" x={-total / 2} y={-15} width={total} height={30} rx={15} />
      {els}
    </g>
  );
}

// ---------- the whole layer ----------

export type MapProps = {
  geo: Geo;
  scenario: Scenario;
  focus: string;
  /** The world the doors and tokens stand in: the committed one, or the time lever's preview. */
  world: World;
  looks: Looks;
  placed: Map<string, Placed>;
  doorSets: DoorSet[];
  bloomDelay: number;
  hint?: Hint;
  dragging: boolean;
  hoverDoor?: PlacedDoor;
  hoverState?: { machine: string; kind: string };
  route?: Route;
  trail?: Trail;
  notice?: Notice;
  peek: boolean;
};

export function SpotMap(props: MapProps) {
  const { geo, world, hint, looks, placed } = props;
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

  // What a door is pointing at: the aimed one mid-drag, else the hovered one.
  const aimDoor = hint?.aim ? doors.find((d) => d.tokenId === hint.tokenId && d.event === hint.event) : undefined;
  const hoverDoor = !props.dragging ? props.hoverDoor : undefined;
  const focusDoor = aimDoor ?? hoverDoor;

  // The way a door leads. Mid-drag it draws itself as far as the pointer has got.
  let doorPath: ReactNode = null;
  if (focusDoor) {
    const p = panelOf(geo, focusDoor.machine);
    const e = p && edgeFor(p, focusDoor.from, focusDoor.to, focusDoor.event);
    if (p && e) {
      const pts = edgePts(geo, p, e);
      const full = !aimDoor || hint?.aim?.startsWith("state-") || focusDoor.to === null;
      const prog = full ? 1 : pointer ? Math.max(0.12, progressAlong(pts, pointer)) : 0.12;
      const ok = focusDoor.tone === "ok";
      const cls = ok ? "ok" : focusDoor.tone === "guard" || focusDoor.tone === "order" ? "no" : focusDoor.tone === "timer" ? "time" : "far";
      doorPath = (
        <g className={`sd-door-path ${cls} ${aimDoor ? "live" : "hover"}`} key={`${focusDoor.tokenId}-${focusDoor.event}-${aimDoor ? "a" : "h"}`}>
          <path d={roundedPath(pts)} pathLength={1} strokeDasharray={ok ? `${prog} 1` : "0.012 0.012"} />
          <path className="sd-door-path-head" d={arrowHead(pts, 6)} opacity={prog > 0.97 ? 1 : 0} />
        </g>
      );
    }
  }

  // ---------- just happened: the path each moved token took; stay-puts pulse ----------
  const trailEls: ReactNode[] = [];
  if (props.trail && (props.trail.last.kind === "step" || props.trail.last.kind === "time")) {
    const kind = props.trail.last.kind;
    props.trail.last.lines.forEach((l, i) => {
      const p = panelOf(geo, l.machine);
      if (!p) return;
      if (l.from === l.to) {
        const at = placed.get(`tk-${l.rowId}-${l.machine}`);
        if (at) trailEls.push(<rect key={`p${i}`} className="sd-pulse" x={at.x - at.w / 2 - 4} y={at.y - 15} width={at.w + 8} height={30} rx={15} style={{ animationDelay: `${i * 120}ms` }} />);
        return;
      }
      const e = edgeFor(p, l.from, l.to);
      if (!e) return;
      trailEls.push(
        <g key={`t${i}`} className={`sd-trail ${kind === "time" ? "time" : ""}`}>
          <path d={roundedPath(edgePts(geo, p, e))} pathLength={1} style={{ animationDelay: `${i * 160}ms` }} />
        </g>,
      );
    });
  }

  // ---------- who sends a chain door's event: their doors, or their tokens with the door to use ----------
  const senderRings: ReactNode[] = [];
  const sourceIds = new Set<string>();
  if (focusDoor?.kind === "link") {
    // The events over there that send this one in (one per event, however many states send it).
    const events = [...new Set(linkSources(props.scenario, focusDoor.machine, focusDoor.event).filter((x) => x.machine === focusDoor.by).map((x) => x.event))];
    for (const r of Object.values(world.rows)) {
      const st = r.states[focusDoor.by];
      if (!st || stateOf(manifest(world, focusDoor.by), st.kind)?.final) continue;
      const tid = `tk-${r._id}-${focusDoor.by}`;
      const at = placed.get(tid);
      if (!at) continue;
      const open = doors.filter((d) => d.tokenId === tid && events.includes(d.event));
      if (open.length) {
        // Its doors are open right here: point at them.
        for (const d of open) {
          sourceIds.add(doorId(d));
          senderRings.push(<path key={`th-${doorId(d)}`} className="sd-sender-thread" d={`M${focusDoor.x},${focusDoor.y} L${d.x},${d.y}`} />);
        }
        continue;
      }
      senderRings.push(<rect key={r._id} className="sd-sender-ring" x={at.x - at.w / 2 - 6} y={at.y - 17} width={at.w + 12} height={34} rx={17} />);
      senderRings.push(<path key={r._id + "t"} className="sd-sender-thread" d={`M${focusDoor.x},${focusDoor.y} L${at.x},${at.y}`} />);
      const text = events.join(" · ");
      const w = text.length * 6.95 + 22;
      const left = at.x + at.w / 2 + 12 + w > geo.W - 8;
      senderRings.push(
        <g key={`${r._id}-src`} className="sd-source" transform={`translate(${left ? at.x - at.w / 2 - 12 - w : at.x + at.w / 2 + 12},${at.y - 11})`}>
          <rect width={w} height={22} rx={11} />
          <text x={11} y={15}>
            {text}
          </text>
        </g>,
      );
    }
  }

  // ---------- why a door or state is shut ----------
  let bubble: ReactNode = null;
  if (aimDoor && aimDoor.tone !== "ok" && aimDoor.reason) {
    const { w, h } = bubbleSize(aimDoor.reason);
    const home = props.doorSets.find((x) => x.tid === aimDoor.tokenId)?.center ?? aimDoor;
    const avoid = [
      ...doors.filter((x) => x !== aimDoor).map((x) => ({ x: x.x, y: x.y, w: x.w, h: DOOR_H })),
      { x: home.x, y: home.y, w: 90, h: 40 },
      ...(aimDoor.dest ? [{ x: aimDoor.dest.x, y: aimDoor.dest.y, w: 90, h: 40 }] : []),
    ];
    bubble = <Bubble x={0} y={0} at={besideDoor(geo, aimDoor, home, w, h, avoid)} text={aimDoor.reason} tone={aimDoor.tone} W={geo.W} />;
  }
  else if (hint?.aim?.startsWith("state-") && hint.tone && hint.tone !== "ok" && hint.reason) {
    const p = panelOf(geo, hint.machine);
    const r = p && hint.to ? nodeRect(geo, p, hint.to) : undefined;
    if (r) bubble = <Bubble x={r.x + r.w / 2} y={r.y - 8} text={hint.reason} tone={hint.tone} W={geo.W} />;
  }
  let notice: ReactNode = null;
  if (props.notice) {
    const n = props.notice;
    const d = n.door ? doors.find((x) => doorId(x) === n.door) : undefined;
    if (d) {
      const { w, h } = bubbleSize(n.text);
      const avoid = [...doors.filter((x) => x !== d).map((x) => ({ x: x.x, y: x.y, w: x.w, h: DOOR_H })), { x: n.x, y: n.y, w: 100, h: 50 }];
      notice = <Bubble key={n.id} x={0} y={0} at={besideDoor(geo, d, n, w, h, avoid)} text={n.text} tone={n.tone} W={geo.W} />;
    } else notice = <Bubble key={n.id} x={n.x} y={n.y - 22} text={n.text} tone={n.tone} W={geo.W} />;
  }

  // ---------- the route to a hovered state: a chip of doors, the first one lit on the token ----------
  let chip: ReactNode = null;
  let routeId: string | undefined;
  const routeRings: ReactNode[] = [];
  if (props.hoverState && props.route && !props.dragging) {
    const { machine, kind } = props.hoverState;
    const p = panelOf(geo, machine);
    const r = p && nodeRect(geo, p, kind);
    if (p && r && props.route.machine === machine && props.route.kind === kind && props.route.steps?.length !== 0) {
      const first = props.route.steps?.[0];
      const fd = first && doors.find((d) => d.machine === first.machine && d.event === first.event && (!first.tokenId || d.tokenId === first.tokenId));
      routeId = fd && doorId(fd);
      // The first step is another token's (its doors aren't open): ring that token instead.
      if (first && !fd && first.tokenId) {
        const at = placed.get(first.tokenId);
        if (at) routeRings.push(<rect key="rr" className="sd-route-ring" x={at.x - at.w / 2 - 6} y={at.y - 17} width={at.w + 12} height={34} rx={17} />);
      }
      // Below the box, above it, or to either side, near or a little further
      // out: whichever covers the least. States and doors weigh most.
      const cw = chipWidth(props.route);
      const c = center(r);
      const spots: Pt[] = [
        { x: c.x, y: r.y + r.h + 24 },
        { x: c.x, y: r.y - 24 },
        { x: r.x + r.w + cw / 2 + 14, y: c.y },
        { x: r.x - cw / 2 - 14, y: c.y },
        { x: c.x, y: r.y + r.h + 58 },
        { x: c.x, y: r.y - 58 },
        { x: r.x + cw / 2, y: r.y + r.h + 24 },
        { x: r.x + r.w - cw / 2, y: r.y + r.h + 24 },
        { x: r.x + cw / 2, y: r.y - 24 },
        { x: r.x + r.w - cw / 2, y: r.y - 24 },
      ];
      const marks: { x: number; y: number; w: number; h: number; k: number }[] = [];
      for (const e of p.layout.edges) {
        const lo = looks[machine]?.edges[e.id];
        if (!lo || lo.o < 0.3) continue;
        const pts = edgePts(geo, p, e);
        for (let i = 1; i < pts.length; i++) for (let t = 0; t <= 1; t += 0.1) marks.push({ x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t, y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t, w: 0, h: 0, k: lo.o > 0.6 ? 1 : 0.3 });
        if (e.label && lo.label) {
          const q = toScreen(geo, p, { x: e.label.x + e.label.w / 2, y: e.label.y + e.label.h / 2 });
          marks.push({ ...q, w: e.label.w * geo.s, h: 14, k: 6 });
        }
      }
      for (const n of Object.values(p.layout.nodes)) {
        const nr = nodeRect(geo, p, n.kind);
        if (nr) marks.push({ ...center(nr), w: nr.w, h: nr.h, k: (looks[machine]?.nodes[n.kind]?.o ?? 0) > 0.5 ? 12 : 4 });
      }
      for (const d of doors) marks.push({ x: d.x, y: d.y, w: d.w, h: DOOR_H, k: 12 });
      const cost = (q: Pt) =>
        marks.reduce((a, m) => a + (Math.abs(m.x - q.x) < cw / 2 + m.w / 2 + 6 && Math.abs(m.y - q.y) < 15 + m.h / 2 + 4 ? m.k : 0), 0) +
        (q.x - cw / 2 < 8 || q.x + cw / 2 > geo.W - 8 || q.y < 14 || q.y > geo.H - 90 ? 1000 : 0) +
        Math.hypot(q.x - c.x, q.y - c.y) / 200;
      const best = spots.reduce((a, b) => (cost(b) < cost(a) ? b : a));
      chip = <RouteChip at={best} route={props.route} />;
    }
  }

  return (
    <svg ref={svg} className={`sd-map ${props.peek ? "peek" : ""}`} width={geo.W} height={geo.H}>
      <rect width={geo.W} height={geo.H} fill={C.paper} />
      <Ground geo={geo} scenario={props.scenario} focus={props.focus} />
      {geo.panels.map((p) => (
        <Panel key={p.machine} geo={geo} p={p} scenario={props.scenario} look={looks[p.machine]} />
      ))}
      <g className="sd-trails">{trailEls}</g>
      {doorPath}
      <g className="sd-senders">{senderRings}</g>
      <g>{routeRings}</g>
      {props.doorSets.map((set) => (
        <Doors
          key={set.tid}
          set={set}
          world={world}
          delay={props.bloomDelay}
          aimId={aimDoor && doorId(aimDoor)}
          hoverId={hoverDoor && doorId(hoverDoor)}
          routeId={routeId}
          sources={sourceIds}
          dim={!!props.hoverState && !props.dragging}
          hidden={props.peek}
        />
      ))}
      {chip}
      {bubble}
      {notice}
    </svg>
  );
}
