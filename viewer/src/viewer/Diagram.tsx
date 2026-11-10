// One machine, drawn from its manifest. The same drawing serves three views:
// the rules alone, a type's rows counted on each state, and one real row,
// whose token sits on its state with its next moves as doors around it.
//
// What's quiet and what isn't: states away from the token are present but
// quiet, so the shape can be learned. Arrows are hidden unless they touch
// the token's state or the state under the pointer. An event's name appears
// once: on its door, or on its arrow when another state is hovered. Raw
// identifiers only appear in cards.
import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { Info, Ring, Spinner, timerLeft, useDismiss, useNow, useWidth } from "./bits";
import { Icon } from "./icons";
import { DOOR_H, H, along, layout, placeDoors, type Box, type Edge, type Pt } from "./layout";
import type { Counts, Details, Field, HistoryEntry, Manifest, SendResult, Survey, SurveyedEvent, Timer, Transition } from "./types";
import { ago, duration, fullTime, human, span } from "./words";

export type Sender = "role" | "server" | "timer" | "link";
/** Who sends an event from a state: the state's own timer, the server, a role, or another machine. */
export function senderOf(m: Manifest, from: string, event: string): { sender: Sender; name: string; timer?: Manifest["states"][number]["timers"][number] } {
  const timer = m.states.find((state) => state.kind === from)?.timers.find((item) => item.event === event);
  if (timer) return { sender: "timer", name: "timer", timer };
  const group = m.events.find((item) => item.type === event)?.from ?? "server";
  return { sender: group === "server" ? "server" : group in m.callers ? "role" : "link", name: group };
}
/** The steps in another machine that send this one `event`: a link, or the create that bears its rows. */
export function causesOf(all: Manifest[], m: Manifest, sender: string, event: string) {
  const other = all.find((item) => item.name === sender);
  return (other?.transitions ?? []).filter((item) => [...item.sends, ...item.creates].some((link) => link.machine === m.name && link.event === event)).map((item) => ({ machine: other!, from: item.from, event: item.event }));
}

/** A row on the drawing: its survey, its history, and (when the app allows it) a way to send. */
export type RowOnDiagram = {
  survey: Survey;
  history: HistoryEntry[];
  since?: number;
  /** A row some state data or a link's door points at: its name, and where to open it. */
  ref: (table: string | undefined, id: string) => { label: string; href?: string };
  /** The table another machine's rows are on, for a link's door. */
  tableOf: (machine: string) => string | undefined;
  send?: (event: { type: string } & Record<string, unknown>) => Promise<SendResult>;
};
export type DiagramProps = {
  manifest: Manifest;
  all: Manifest[];
  details?: Details;
  /** The happy path, if the app's config names one. */
  path?: string[];
  counts?: Counts | null;
  selected?: string | null;
  onSelect?: (kind: string) => void;
  row?: RowOnDiagram;
};

type Hover = { on: "state"; kind: string } | { on: "door"; event: string } | { on: "edge"; id: string } | null;
type Door = { key: string; event: SurveyedEvent; edge: Edge; to: string | null; sender: Sender; label: string; timer?: Timer; total?: number; w: number; at: Pt; shut: boolean; can: boolean; href?: string };

const textWidth = (text: string, size = 12) => text.length * size * 0.52;
const DATA_LINE = 16;
const MAX_DATA = 4;

export function Diagram({ manifest, all, details, path, counts, selected, onSelect, row }: DiagramProps) {
  const [frame, width] = useWidth<HTMLDivElement>();
  const [hover, setHover] = useState<Hover>(null);
  const [pending, setPending] = useState<string | null>(null);
  const [form, setForm] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<{ event: string; reasons: string[] } | null>(null);

  const token = row?.survey.kind;
  // The token's state shows its data: the fields this state has, with this row's values.
  const data = useMemo(() => (row ? Object.entries(row.survey.state).filter(([field]) => field !== "kind") : []), [row]);
  const shown = data.slice(0, data.length > MAX_DATA ? MAX_DATA - 1 : MAX_DATA);
  const lines = shown.length + (data.length > shown.length ? 1 : 0);
  const lay = useMemo(() => layout(manifest, token && lines ? { [token]: lines * DATA_LINE + 6 } : {}, path), [manifest, token, lines, path]);
  const scale = width ? Math.min(1, width / lay.width) : 1;
  // Drawn smaller to fit, its words stay near the size they'd be: `k` is how much bigger they're set, up to a quarter.
  const k = Math.min(1.25, 1 / scale);
  const px = (p: Pt) => ({ left: (p.x - lay.x) * scale, top: (p.y - lay.y) * scale });

  // The token's next moves, one door per event the survey lists, each on the arrow to where it leads (or would).
  const doors = useMemo<Door[]>(() => {
    if (!row || !token || !lay.boxes[token]) return [];
    const list = row.survey.events.flatMap((event) => {
      const first = manifest.transitions.find((item) => item.from === token && item.event === event.event);
      const to = event.allowed === true ? event.to : (first?.to ?? null);
      const edge = lay.byId[`${token}>${to ?? token}`];
      if (!edge) return [];
      const { sender } = senderOf(manifest, token, event.event);
      const timer = sender === "timer" ? row.survey.timers.find((item) => item.event === event.event) : undefined;
      const label = human(event.event);
      const shut = event.allowed === false;
      const w = Math.round(34 + textWidth(label) * k + (timer ? 28 * k : 0) + (shut ? 17 : 0) + (event.allowed === "needs_input" ? 11 * k : 0));
      const total = manifest.states.find((state) => state.kind === token)?.timers.find((item) => item.event === event.event)?.after;
      const can = !!row.send && (sender === "role" || sender === "server");
      const href = sender === "link" && event.via ? row.ref(row.tableOf(event.from), event.via).href : undefined;
      return [{ key: event.event, event, edge, to, sender, label, timer, total, w, at: { x: 0, y: 0 }, shut, can, href }];
    });
    const at = placeDoors(lay, token, list.map(({ key, edge, w }) => ({ key, edge, w }))); // prettier-ignore
    return list.map((door) => ({ ...door, at: at[door.key] ?? door.at }));
  }, [row, token, lay, manifest, k]);

  // Where it has been: each step in its history that moved it, oldest first, as the arrows it took.
  const trail = useMemo(() => {
    const steps = (row?.history ?? []).filter((fact) => fact.kind === "step" && fact.from !== fact.to).reverse();
    const taken: { edge: Edge; times: number; last: boolean }[] = [];
    steps.forEach((fact, index) => {
      const edge = lay.byId[`${fact.from}>${fact.to}`];
      if (!edge) return;
      const seen = taken.find((item) => item.edge === edge);
      for (const item of taken) item.last = false;
      if (seen) [seen.times, seen.last] = [seen.times + 1, index === steps.length - 1];
      else taken.push({ edge, times: 1, last: index === steps.length - 1 });
    });
    return taken;
  }, [row?.history, lay]);

  const hovered = hover?.on === "state" ? hover.kind : undefined;
  // The state whose arrows in and out are drawn: the one under the pointer, or else the one picked.
  const focus = hovered ?? (hover ? undefined : (selected ?? undefined));
  // From the token to the hovered state: the fewest steps, as the events to send.
  const route = useMemo(() => (token && hovered && hovered !== token ? shortest(manifest, token, hovered) : []), [manifest, token, hovered]);
  const routeEdges = new Set(route.map((step) => `${step.from}>${step.to}`));
  const doorEdges = new Set(doors.map((door) => door.edge.id));
  const hoverDoor = hover?.on === "door" ? doors.find((door) => door.key === hover.event) : undefined;

  // Each arrow's part in the picture, or none: hidden.
  type Role = "spine" | "door" | "shut" | "in" | "out" | "route" | "lit";
  const labelled = new Set<string>();
  const looks = lay.edges.flatMap((edge) => {
    let role: Role | undefined;
    if (!row && edge.spine) role = "spine";
    const door = doors.filter((item) => item.edge === edge);
    if (door.length) role = door.every((item) => item.shut) ? "shut" : "door";
    if (focus && edge.to === focus && !edge.stay) role = "in";
    if (focus && edge.from === focus && !(focus === token && doorEdges.has(edge.id))) role = "out";
    if (routeEdges.has(edge.id)) role = "route";
    if (hoverDoor?.edge === edge || (hover?.on === "edge" && hover.id === edge.id)) role = "lit";
    return role ? [{ edge, role }] : [];
  });
  // An arrow is named by its events. A name several arrows share (seven states all take Suspend) is written
  // once, where they meet: by the hovered state. A name of its own sits out along its arrow, clear of the others.
  const named = looks.filter(({ edge, role }) => (role === "in" || role === "out" || (role === "lit" && hover?.on === "edge")) && !(edge.from === token && doorEdges.has(edge.id)));
  const textOf = (edge: Edge) => edge.events.map(human).join(" · ");
  const taken: { x: number; y: number; w: number }[] = [];
  const labels = named.flatMap(({ edge, role }) => {
    const text = textOf(edge);
    if (labelled.has(`${role}:${text}`)) return [];
    labelled.add(`${role}:${text}`);
    const shared = named.filter((other) => other.role === role && textOf(other.edge) === text).length > 1;
    const out = Math.min(edge.len * 0.42, 70);
    const far = role === "in" ? !shared : shared;
    const at = edge.stay ? { x: edge.poly[10].x, y: edge.poly[10].y - 9 } : along(edge.poly, role === "lit" || edge.len < 190 ? edge.len / 2 : far ? out : edge.len - Math.min(out, 46));
    // Two names that would land on each other: the later one steps up, clear of the first.
    const w = textWidth(text, 11.5 * k) + 10;
    for (let tries = 0; tries < 6 && taken.some((other) => Math.abs(other.y - at.y) < 15 && Math.abs(other.x - at.x) < (other.w + w) / 2); tries++) at.y -= 16;
    taken.push({ ...at, w });
    return [{ edge, role, at, text }];
  });

  async function fire(event: string, payload: Record<string, unknown> = {}) {
    if (!row?.send || pending) return;
    setPending(event);
    setRefusal(null);
    setForm(null);
    try {
      const result = await row.send({ type: event, ...payload });
      if (result.status === "rejected") setRefusal({ event, reasons: result.reasons });
    } catch (error) {
      setRefusal({ event, reasons: [messageOf(error)] });
    } finally {
      setPending(null);
    }
  }
  const press = (door: Door) => {
    if (!door.can || pending) return;
    if (door.event.fields.length) setForm(form === door.key ? null : door.key);
    else void fire(door.key);
  };

  const neighbours = new Set(focus ? lay.edges.filter((edge) => edge.from === focus || edge.to === focus).flatMap((edge) => [edge.from, edge.to]) : []);
  const leadsTo = new Set(doors.filter((door) => !door.shut && door.to).map((door) => door.to!));
  const formDoor = doors.find((door) => door.key === form);
  const refusedDoor = doors.find((door) => door.key === refusal?.event);
  const tokenBox = token ? lay.boxes[token] : undefined;

  return (
    <div className="mv-diagram" ref={frame}>
      <svg className="mv-map" width={lay.width * scale} height={lay.height * scale} viewBox={`${lay.x} ${lay.y} ${lay.width} ${lay.height}`} style={{ "--k": k } as CSSProperties}>
        {/* History under everything: the arrows this row took, warm. */}
        <g className="mv-trails">
          {trail.map(({ edge, times, last }, index) => (
            <path key={`${edge.id}:${times}`} className={`mv-trail ${last ? "last" : ""}`} d={edge.d} pathLength={1} style={{ animationDelay: `${Math.min(index * 90, 900)}ms` }} />
          ))}
        </g>
        <circle className="mv-start" cx={lay.start.x} cy={lay.start.y} r={4} />
        <g className="mv-edges">
          {looks.map(({ edge, role }) => (
            <g key={edge.id} className={`mv-edge ${role}`} onMouseEnter={() => setHover({ on: "edge", id: edge.id })} onMouseLeave={() => setHover(null)}>
              <path className="mv-edge-hit" d={edge.d} />
              <path className="mv-edge-line" d={edge.d} />
              <path className="mv-edge-head" d={edge.head} />
            </g>
          ))}
        </g>
        {lay.kinds.map((kind) => {
          const box = lay.boxes[kind];
          const lit = kind === token || kind === focus || kind === selected || hoverDoor?.to === kind || neighbours.has(kind) || routeEdges.has(`${route.find((step) => step.to === kind)?.from}>${kind}`);
          const near = !lit && leadsTo.has(kind);
          const count = counts?.counts[kind];
          return (
            <g
              key={kind}
              className={`mv-state ${kind === token ? "token" : ""} ${lit ? "lit" : near ? "near" : ""} ${box.final ? "final" : ""} ${kind === selected ? "picked" : ""} ${onSelect ? "can" : ""}`}
              onMouseEnter={() => setHover({ on: "state", kind })}
              onMouseLeave={() => setHover(null)}
              onClick={() => onSelect?.(kind)}
            >
              <rect className="mv-state-box" x={box.x} y={box.y} width={box.w} height={box.h} rx={10} />
              {box.final && <rect className="mv-state-inner" x={box.x + 3} y={box.y + 3} width={box.w - 6} height={box.h - 6} rx={7.5} />}
              <text className="mv-state-name" x={box.cx} y={box.cy + 4.5}>
                {human(kind)}
              </text>
              {kind === token &&
                shown.map(([field, value], index) => (
                  <DataLine key={field} box={box} index={index} field={field} value={value} table={details?.ids[kind]?.[field]} refOf={row!.ref} />
                ))}
              {kind === token && data.length > shown.length && (
                <text className="mv-data-key" x={box.x + 13} y={box.cy + H / 2 + 8 + shown.length * DATA_LINE}>
                  +{data.length - shown.length}
                </text>
              )}
              {!!count && <CountBadge box={box} text={countText(count, counts!)} />}
            </g>
          );
        })}
        <g className="mv-labels">
          {labels.map(({ edge, role, at, text }) => (
            <text key={edge.id} className={`mv-label ${role}`} x={at.x} y={at.y + 4}>
              {text}
            </text>
          ))}
        </g>
        {/* The token: one mark, on the row's state. It moves when the row does. */}
        {tokenBox && <circle className="mv-token" r={4.5} style={{ transform: `translate(${tokenBox.x + 14}px, ${tokenBox.cy}px)` }} />}
        <g className={`mv-doors ${hover && hover.on !== "door" ? "back" : ""}`}>
          {doors.map((door) => {
            const busy = pending === door.key;
            const Tag = door.href ? "a" : "g";
            return (
              <Tag
                key={`${token}:${door.key}`}
                href={door.href}
                className={`mv-door ${door.sender} ${door.shut ? "shut" : ""} ${door.can ? "can" : ""} ${door.href ? "goes" : ""} ${busy ? "busy" : ""} ${pending && !busy ? "wait" : ""} ${hoverDoor === door || route[0]?.event === door.key ? "hover" : ""}`}
                transform={`translate(${door.at.x - door.w / 2}, ${door.at.y - DOOR_H / 2})`}
                onMouseEnter={() => setHover({ on: "door", event: door.key })}
                onMouseLeave={() => setHover(null)}
                onClick={() => press(door)}
                role={door.can ? "button" : undefined}
                aria-disabled={door.can && !!pending}
              >
                <rect className="mv-door-bg" width={door.w} height={DOOR_H} rx={DOOR_H / 2} />
                {busy ? <SvgSpinner cx={14} cy={12} /> : door.timer ? <DoorRing timer={door.timer} total={door.total} since={row?.since} /> : <Icon name={door.sender} x={7} y={5} size={14} />}
                <text className="mv-door-name" x={25} y={16}>
                  {door.label}
                  {door.event.allowed === "needs_input" && <tspan className="mv-door-more"> …</tspan>}
                </text>
                {door.timer && <DoorLeft timer={door.timer} x={door.w - 10} />}
                {door.shut && <Icon name="lock" x={door.w - 21} y={5.5} size={13} className="mv-door-lock" />}
              </Tag>
            );
          })}
        </g>
      </svg>

      {hover?.on === "door" && hoverDoor && !form && (
        <Floating at={px({ x: hoverDoor.edge.side === "right" ? hoverDoor.at.x - hoverDoor.w / 2 : hoverDoor.at.x, y: hoverDoor.at.y })} below start={hoverDoor.edge.side === "right"} gap={(DOOR_H / 2 + 8) * scale}>
          <TransitionCard manifest={manifest} all={all} from={token!} events={[hoverDoor.key]} surveyed={hoverDoor.event} via={hoverDoor.event.via ? row!.ref(row!.tableOf(hoverDoor.event.from), hoverDoor.event.via).label : undefined} />
        </Floating>
      )}
      {hover?.on === "edge" && lay.byId[hover.id] && lay.byId[hover.id].from !== "start" && !(lay.byId[hover.id].from === token && doorEdges.has(hover.id)) && (
        <Floating at={px(along(lay.byId[hover.id].poly, lay.byId[hover.id].len / 2))} below gap={16}>
          <TransitionCard manifest={manifest} all={all} from={lay.byId[hover.id].from} events={lay.byId[hover.id].events} to={lay.byId[hover.id].stay ? null : lay.byId[hover.id].to} />
        </Floating>
      )}
      {hovered && hovered !== token && lay.boxes[hovered] && (
        <Floating at={px({ x: lay.boxes[hovered].cx, y: lay.boxes[hovered].lane > 0 ? lay.boxes[hovered].y + lay.boxes[hovered].h : lay.boxes[hovered].y })} below={lay.boxes[hovered].lane > 0} gap={lay.boxes[hovered].lane > 0 ? 10 : 46 * scale}>
          <StateCard manifest={manifest} all={all} kind={hovered} route={route} />
        </Floating>
      )}
      {formDoor && (
        <Floating at={px(formDoor.at)} below gap={DOOR_H / 2 + 8} solid>
          <PayloadForm fields={details?.payloads[formDoor.key] ?? formDoor.event.fields.map((name) => ({ name: name.replace(/\?$/, ""), type: "string" as const, optional: name.endsWith("?") }))} busy={!!pending} onSend={(payload) => void fire(formDoor.key, payload)} onClose={() => setForm(null)} />
        </Floating>
      )}
      {refusal && (
        <Floating at={px(refusedDoor?.at ?? { x: tokenBox?.cx ?? 0, y: tokenBox?.cy ?? 0 })} below gap={DOOR_H / 2 + 8} solid>
          <button className="mv-refusal" onClick={() => setRefusal(null)}>
            <Icon name="lock" size={13} />
            <span>{refusal.reasons.join(" ") || "Refused."}</span>
          </button>
        </Floating>
      )}
    </div>
  );
}

// How many rows are in a state, on its corner.
function CountBadge({ box, text }: { box: Box; text: string }) {
  const w = Math.max(22, textWidth(text, 11.5) + 14);
  return (
    <g className="mv-count" transform={`translate(${box.x + box.w - w + 8}, ${box.y - 11})`}>
      <rect width={w} height={20} rx={10} />
      <text x={w / 2} y={14}>
        {text}
      </text>
    </g>
  );
}
const countText = (count: number, counts: Counts) => (counts.capped && count >= counts.limit ? `${count}+` : String(count));
const messageOf = (error: unknown) => {
  const data = (error as { data?: { message?: string } })?.data;
  return data?.message ?? (error instanceof Error ? error.message : String(error));
};

/** The fewest steps from one state to another, as transitions. Empty if there's no way. */
export function shortest(m: Manifest, from: string, to: string): Transition[] {
  const came = new Map<string, Transition>();
  const queue = [from];
  for (let head = 0; head < queue.length; head++)
    for (const item of m.transitions) {
      if (item.from !== queue[head] || item.to === null || item.to === from || came.has(item.to)) continue;
      came.set(item.to, item);
      queue.push(item.to);
    }
  const steps: Transition[] = [];
  for (let at = to; came.has(at); at = came.get(at)!.from) steps.unshift(came.get(at)!);
  return steps;
}

/** A value from a state's data, as a few characters: a time as how long ago, a row as its name. */
function show(field: string, value: unknown, now: number): { text: string; title?: string } {
  if (typeof value === "number" && value > 1e11 && value < 1e13) return { text: value > now ? `in ${span(value - now)}` : `${ago(value, now)}${now - value < 5_000 ? "" : " ago"}`, title: fullTime(value) };
  if (typeof value === "number") return { text: String(Math.round(value * 100) / 100) };
  if (typeof value === "string") return { text: value.length > 22 ? `${value.slice(0, 21)}…` : value, title: value };
  if (typeof value === "boolean") return { text: value ? "yes" : "no" };
  if (value === null || value === undefined) return { text: "none" };
  return { text: Array.isArray(value) ? `${value.length} items` : "{…}", title: JSON.stringify(value) };
}

function DataLine({ box, index, field, value, table, refOf }: { box: Box; index: number; field: string; value: unknown; table?: string; refOf: RowOnDiagram["ref"] }) {
  const now = useNow();
  const y = box.cy + H / 2 + 8 + index * DATA_LINE;
  const ref = table && typeof value === "string" ? refOf(table, value) : undefined;
  const { text, title } = ref ? { text: ref.label, title: undefined } : show(field, value, now);
  const body = (
    <text className={`mv-data-value ${ref?.href ? "ref" : ""}`} x={box.x + box.w - 13} y={y}>
      {title && <title>{title}</title>}
      {text}
    </text>
  );
  return (
    <>
      <text className="mv-data-key" x={box.x + 13} y={y}>
        {human(field)}
      </text>
      {ref?.href ? <a href={ref.href}>{body}</a> : body}
    </>
  );
}

// A timer's door: its ring empties toward the real due time, and says what's left.
function DoorRing({ timer, total, since }: { timer: Timer; total?: number; since?: number }) {
  return <Ring cx={14} cy={12} left={timerLeft(timer, useNow(), total, since)} />;
}
function DoorLeft({ timer, x }: { timer: Timer; x: number }) {
  const left = timer.dueAt - useNow();
  return (
    <text className="mv-door-left" x={x} y={16}>
      {left > 0 ? span(left) : "due"}
    </text>
  );
}
const SvgSpinner = ({ cx, cy }: { cx: number; cy: number }) => (
  <path className="mv-door-spin" d={`M${cx},${cy - 5.5} a5.5,5.5 0 1 1 -5.5,5.5`}>
    <animateTransform attributeName="transform" type="rotate" from={`0 ${cx} ${cy}`} to={`360 ${cx} ${cy}`} dur="0.8s" repeatCount="indefinite" />
  </path>
);

/** Something floating over the drawing: centred on a point, above or below it. `solid` takes the pointer (a form). */
function Floating({ at, below, start, gap, solid, children }: { at: { left: number; top: number }; below?: boolean; start?: boolean; gap: number; solid?: boolean; children: ReactNode }) {
  return (
    <div className={`mv-float ${below ? "below" : "above"} ${start ? "start" : ""} ${solid ? "solid" : ""}`} style={{ left: at.left, top: at.top + (below ? gap : -gap) }}>
      {children}
    </div>
  );
}

const WHO: Record<Sender, (name: string) => string> = { role: (name) => human(name), server: () => "Server", timer: () => "Timer", link: (name) => human(name) };

/** A door's or an arrow's card: who sends it, its guards (and how they went for this row), what it does, and its raw names. */
function TransitionCard({ manifest, all, from, events, to, surveyed, via }: { manifest: Manifest; all: Manifest[]; from: string; events: string[]; to?: string | null; surveyed?: SurveyedEvent; via?: string }) {
  return (
    <div className="mv-card">
      {events.map((event) => {
        const items = manifest.transitions.filter((item) => item.from === from && item.event === event && (to === undefined || item.to === to));
        const { sender, name, timer } = senderOf(manifest, from, event);
        const causes = sender === "link" ? causesOf(all, manifest, name, event) : [];
        const fields = manifest.events.find((item) => item.type === event)?.fields ?? [];
        // A reason the survey gave that no guard below explains (the state itself refusing) is said on its own.
        const explained = new Set(items.flatMap((item) => item.guards.filter((guard) => surveyed?.guards.some((ran) => ran.guard === guard && !ran.passed)).map((guard) => manifest.guards[guard])));
        const other = (surveyed?.reasons ?? []).filter((reason) => !explained.has(reason));
        return (
          <section key={event}>
            <header>
              <code>{event}</code>
              <span className="mv-card-who">
                <Icon name={sender} size={13} />
                {WHO[sender](name)}
                {timer && <em>{timer.after !== undefined ? `after ${duration(timer.after)}` : `at ${timer.at}`}</em>}
                {via && <em>{via}</em>}
              </span>
            </header>
            {causes.length > 0 && (
              <p className="mv-card-line">
                <Icon name="send" size={13} title="Sent when" />
                <span>
                  {human(name)}: {[...new Set(causes.map((cause) => human(cause.event)))].join(", ")}
                </span>
              </p>
            )}
            {items.map((item, index) => (
              <div className="mv-card-way" key={index}>
                <p className="mv-card-to">
                  {item.order && <span className="mv-card-order">{item.order.index}</span>}
                  <Icon name={item.to === null ? "loop" : "send"} size={13} title={item.to === null ? "Stays" : "Goes to"} />
                  {item.to === null ? "Stays" : human(item.to)}
                </p>
                {item.guards.map((guard) => {
                  const ran = surveyed?.guards.find((each) => each.guard === guard);
                  return (
                    <p className={`mv-card-line guard ${ran ? (ran.passed ? "passed" : "failed") : ""}`} key={guard}>
                      <Icon name={ran ? (ran.passed ? "check" : "cross") : "guard"} size={13} title={ran ? (ran.passed ? "Passes for this row" : "Fails for this row") : "Guard"} />
                      <span>
                        <code>{guard}</code>
                        {(!ran || !ran.passed) && <small>{manifest.guards[guard]}</small>}
                      </span>
                    </p>
                  );
                })}
                {item.effect && (
                  <p className="mv-card-line">
                    <Icon name="effect" size={13} title="Effect" />
                    <code>{item.effect}</code>
                  </p>
                )}
                {item.creates.map((rule) => (
                  <p className="mv-card-line" key={`c${rule.machine}`}>
                    <Icon name="create" size={13} title="Creates" />
                    <span>
                      {human(rule.machine)} <code>{rule.event}</code>
                    </span>
                  </p>
                ))}
                {item.sends.map((send) => (
                  <p className="mv-card-line" key={`s${send.machine}${send.event}`}>
                    <Icon name="link" size={13} title={`Tells another machine. If it refuses: ${send.onRefused}`} />
                    <span>
                      {human(send.machine)} <code>{send.event}</code>
                    </span>
                  </p>
                ))}
              </div>
            ))}
            {fields.length > 0 && (
              <p className="mv-card-line">
                <Icon name="payload" size={13} title="Payload" />
                <code>{fields.join(", ")}</code>
              </p>
            )}
            {other.map((reason) => (
              <p className="mv-card-line failed" key={reason}>
                <Icon name="lock" size={13} />
                <span>{reason}</span>
              </p>
            ))}
          </section>
        );
      })}
    </div>
  );
}

/** A hovered state's card: the way there from the token as a row of doors, across machines where a link is needed, then its data fields and timers. */
function StateCard({ manifest, all, kind, route }: { manifest: Manifest; all: Manifest[]; kind: string; route: Transition[] }) {
  const state = manifest.states.find((item) => item.kind === kind);
  if (!state || (!route.length && !state.data.length && !state.timers.length)) return null;
  return (
    <div className="mv-card state">
      {route.length > 0 && (
        <p className="mv-route">
          {route.map((step, index) => {
            const { sender, name } = senderOf(manifest, step.from, step.event);
            const cause = sender === "link" ? causesOf(all, manifest, name, step.event)[0] : undefined;
            const shown = cause ? senderOf(cause.machine, cause.from, cause.event).sender : sender;
            return (
              <span key={index} className="mv-route-step">
                {index > 0 && <Icon name="chevron" size={11} className="mv-route-then" />}
                <span className="mv-chip">
                  <Icon name={shown} size={12} />
                  {cause ? `${lowerFirst(human(cause.machine.name))} ${human(cause.event)}` : human(step.event)}
                </span>
              </span>
            );
          })}
        </p>
      )}
      {state.data.length > 0 && (
        <p className="mv-card-line">
          <Icon name="payload" size={13} title="This state's data" />
          <code>{state.data.join(", ")}</code>
        </p>
      )}
      {state.timers.map((timer) => (
        <p className="mv-card-line" key={timer.event}>
          <Icon name="timer" size={13} title="Timer" />
          <span>
            {human(timer.event)} <em>{timer.after !== undefined ? `after ${duration(timer.after)}` : `at ${timer.at}`}</em>
          </span>
        </p>
      ))}
    </div>
  );
}
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

/** An event's payload, as a small form. Text unless the app's validator says otherwise. */
export function PayloadForm({ fields, busy, onSend, onClose, children }: { fields: Field[]; busy: boolean; onSend: (payload: Record<string, unknown>) => void; onClose: () => void; children?: ReactNode }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const ref = useDismiss(true, onClose);
  const ready = fields.every((field) => field.optional || field.type === "boolean" || (values[field.name] ?? "") !== "");
  const submit = () => {
    const payload: Record<string, unknown> = {};
    for (const field of fields) {
      const text = values[field.name] ?? "";
      if (field.type === "boolean") payload[field.name] = text === "true";
      else if (text === "") continue;
      else if (field.type === "number") payload[field.name] = Number(text);
      else if (field.type === "json") {
        try {
          payload[field.name] = JSON.parse(text);
        } catch {
          payload[field.name] = text;
        }
      } else payload[field.name] = text;
    }
    onSend(payload);
  };
  return (
    <div className="mv-pop mv-form" ref={ref}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (ready && !busy) submit();
        }}
      >
        {children}
        {fields.map((field, index) => (
          <FieldInput key={field.name} field={field} value={values[field.name] ?? ""} focus={index === 0} onChange={(value) => setValues({ ...values, [field.name]: value })} />
        ))}
        <button className="mv-iconbtn go" type="submit" disabled={!ready || busy} aria-label="Send">
          {busy ? <Spinner /> : <Icon name="send" size={15} />}
        </button>
      </form>
    </div>
  );
}

export function FieldInput({ field, value, focus, onChange, options }: { field: Field; value: string; focus?: boolean; onChange: (value: string) => void; options?: { value: string; label: string }[] }) {
  const choices = options ?? field.options?.map((option) => ({ value: option, label: human(option) }));
  return (
    <label className="mv-field">
      <span>{human(field.name)}</span>
      {choices ? (
        <select value={value} onChange={(event) => onChange(event.target.value)} autoFocus={focus}>
          <option value="" />
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : field.type === "boolean" ? (
        <input type="checkbox" checked={value === "true"} onChange={(event) => onChange(String(event.target.checked))} />
      ) : (
        <input type={field.type === "number" ? "number" : "text"} value={value} autoFocus={focus} onChange={(event) => onChange(event.target.value)} spellCheck={false} />
      )}
    </label>
  );
}

/** What the drawing's marks mean, for the ⓘ beside it. */
export function Legend({ row, send }: { row?: boolean; send?: boolean }) {
  return (
    <Info>
      <ul className="mv-legend">
        <li>Drawn from the rules the code runs, laid out along the happy path, left to right. A double border is a final state.</li>
        {row ? (
          <>
            <li>The dot is this row. The amber line is where it has been.</li>
            <li>
              Each pill is something that can happen next, placed toward where it leads. Its glyph says who sends it: <Icon name="role" size={12} /> a person, <Icon name="server" size={12} /> the server, <Icon name="timer" size={12} /> a timer, <Icon name="link" size={12} /> another machine.
            </li>
            <li>
              A dashed pill with <Icon name="lock" size={12} /> is refused right now. Hover it for the guard's reason.
            </li>
            <li>Hover a state for its arrows in and out, and the way there from here.</li>
            {send && <li>Sending is on for this deployment: click a pill to send its event for real.</li>}
          </>
        ) : (
          <li>Hover a state for its arrows in and out. Hover an arrow for its guards, effect and raw names.</li>
        )}
      </ul>
    </Info>
  );
}

