// Direction 5c, Doors: events first. States are quiet places on the map (a
// dot and a name); the loud thing is the events you can send right now,
// opened as doors around the token. Drag the token through a door, or onto
// the state it leads to. Hover a state to see the arrows in and out of it and
// the doors that would get you there. Hold Space to see every arrow.
// Built on 4-sandbox's rules: guards, the time lever, the tape and links.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DraggableRenderer } from "dragology";
import type { Row, Scenario, World } from "../../model/types";
import { entityType, machinesOn, manifest, stateOf } from "../../model/world";
import { layoutMachine, type Dir, type MachineLayout } from "./layout";
import { arrange, placeTokens, placedDoors, type PlacedDoor } from "./geo";
import { DoorMap, Glyph, doorId, type DoorSet, type Notice, type Route, type RouteStep, type Trail } from "./map";
import {
  birth, defaultBirthEvent, findPath, focusTables, formatSpan, guardsOf, norm, relatedTables, tokenId,
  type Last, type Line, type SB, type SenderKind, type Tone,
} from "./sandbox";
import { makeScene, viewOf } from "./scene";
import "./style.css";

type Entry = { id: number; last: Last | { kind: "guard"; key: string; off: boolean }; snap: SB };
type Book = { sb: SB; entries: Entry[]; head: number };

let entryIds = 0;
const snap = (sb: SB): SB => ({ ...sb, pose: undefined, hint: undefined, last: undefined, scrub: 0 });

function fresh(scenario: Scenario, focus: string): Book {
  const now = Date.UTC(2026, 10, 4, 9, 0, 0);
  const world: World = { scenario, now, rows: {} };
  const parentTable = entityType(scenario, focus)?.parent;
  if (parentTable) {
    const type = entityType(scenario, parentTable);
    const row: Row = { _id: `${parentTable}-p`, table: parentTable, name: type?.names[0] ?? parentTable, createdAt: now, states: {}, timers: {}, history: [], failingGuards: [] };
    world.rows[row._id] = row;
  }
  let sb: SB = { world, off: [], focus, nextId: 1, scrub: 0, t0: now };
  const ev = defaultBirthEvent(world, focus);
  const entries: Entry[] = [];
  if (ev) {
    const res = birth(sb, ev);
    if (res.ok) {
      sb = { ...sb, world: res.world, nextId: 2, sel: tokenId(res.rowId, machinesOn(world, focus)[0].name) };
      entries.push({ id: ++entryIds, last: { kind: "step", lines: res.lines }, snap: sb });
    }
  }
  return { sb, entries, head: entries.length - 1 };
}

function splitToken(world: World, tid: string): [string, string] {
  for (const r of Object.values(world.rows)) for (const m of Object.keys(r.states)) if (tokenId(r._id, m) === tid) return [r._id, m];
  return ["", ""];
}

const isFinal = (world: World, rowId: string, machine: string) => {
  const k = world.rows[rowId]?.states[machine]?.kind;
  return !k || !!stateOf(manifest(world, machine), k)?.final;
};

/** After a step, keep the selected token unless it's done; then pick a moved token that isn't. */
function nextSel(world: World, sel: string | undefined, lines: Line[]): string | undefined {
  if (sel) {
    const [r, m] = splitToken(world, sel);
    if (r && !isFinal(world, r, m)) return sel;
  }
  const live = lines.find((l) => !isFinal(world, l.rowId, l.machine));
  return live ? tokenId(live.rowId, live.machine) : sel;
}

function senderKind(scenario: Scenario, by: string): SenderKind {
  if (by === "timer") return "timer";
  if (by === "server") return "server";
  return scenario.manifests.some((m) => m.name === by) ? "link" : "person";
}

/** Which row a click or hover on a state is about: the selected token's, else the newest live one. */
function rowFor(sb: SB, machine: string): string | undefined {
  const [selRow, selMachine] = sb.sel ? splitToken(sb.world, sb.sel) : ["", ""];
  if (selMachine === machine && sb.world.rows[selRow]) return selRow;
  return Object.values(sb.world.rows)
    .filter((r) => r.states[machine] && !stateOf(manifest(sb.world, machine), r.states[machine].kind)?.final)
    .sort((a, b) => b.createdAt - a.createdAt)[0]?._id;
}

const routeCache = new WeakMap<World, Map<string, Route>>();
function routeTo(sb: SB, machine: string, kind: string): Route | undefined {
  const rowId = rowFor(sb, machine);
  if (!rowId) return;
  let byWorld = routeCache.get(sb.world);
  if (!byWorld) routeCache.set(sb.world, (byWorld = new Map()));
  const key = `${rowId}:${machine}:${kind}:${sb.off.join(",")}`;
  if (byWorld.has(key)) return byWorld.get(key);
  let route: Route;
  if (sb.world.rows[rowId].states[machine]?.kind === kind) route = { machine, kind, steps: [], edges: [] };
  else {
    const path = findPath(sb, rowId, machine, kind);
    const steps: RouteStep[] = [];
    for (const st of path ?? []) {
      const l = st.last.kind === "step" || st.last.kind === "time" ? st.last.lines[0] : undefined;
      if (!l) continue;
      steps.push({ machine: l.machine, event: l.event, by: l.by, kind: st.last.kind === "time" ? "timer" : senderKind(sb.world.scenario, l.by) });
    }
    const edges = (path ?? []).flatMap((st) => (st.last.kind === "step" || st.last.kind === "time" ? st.last.lines.filter((l) => l.from !== l.to).map((l) => ({ machine: l.machine, from: l.from, to: l.to })) : []));
    route = { machine, kind, steps: path ? steps : null, edges };
  }
  byWorld.set(key, route);
  return route;
}

export default function Doors({ scenario }: { scenario: Scenario }) {
  const tables = useMemo(() => focusTables(scenario), [scenario]);
  const [focus, setFocus] = useState(tables[0]);
  const books = useRef(new Map<string, Book>());
  const [book, setBook] = useState<Book>(() => fresh(scenario, tables[0]));
  const bookRef = useRef(book);
  bookRef.current = book;
  const sb = book.sb;

  const [layouts, setLayouts] = useState<Record<string, Record<Dir, MachineLayout>>>({});
  useEffect(() => {
    let live = true;
    Promise.all(scenario.manifests.map(async (m) => [m.name, { RIGHT: await layoutMachine(m, scenario.id, "RIGHT"), DOWN: await layoutMachine(m, scenario.id, "DOWN") }] as const)).then(
      (ls) => live && setLayouts(Object.fromEntries(ls)),
    );
    return () => {
      live = false;
    };
  }, [scenario]);

  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 700 });
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const related = useMemo(() => relatedTables(scenario, focus), [scenario, focus]);
  const ready = related.every((t) => machinesOn(scenario, t).every((m) => layouts[m.name]));
  const geo = useMemo(() => (ready && size.w > 300 && size.h > 200 ? arrange(related, layouts, scenario, size.w, size.h) : undefined), [ready, related, layouts, scenario, size.w, size.h]);

  // ---------- the tape ----------
  const [trail, setTrail] = useState<Trail | undefined>();
  const trailTimer = useRef<number | undefined>(undefined);
  const bloomDelay = useRef(0);
  const commit = useCallback((next: SB, last: Entry["last"]) => {
    const id = ++entryIds;
    setBook((b) => {
      const entries = [...b.entries.slice(0, b.head + 1), { id, last, snap: snap(next) }];
      return { sb: snap(next), entries, head: entries.length - 1 };
    });
    if (last.kind === "step" || last.kind === "time") {
      setTrail({ id, last });
      clearTimeout(trailTimer.current);
      trailTimer.current = window.setTimeout(() => setTrail(undefined), 1700);
    }
  }, []);
  const goTo = useCallback((i: number) => {
    bloomDelay.current = 0;
    setBook((b) => (i < 0 || i >= b.entries.length ? b : { ...b, head: i, sb: { ...b.entries[i].snap } }));
  }, []);

  // ---------- refusals linger by the token ----------
  const [notice, setNotice] = useState<Notice | undefined>();
  const noticeTimer = useRef<number | undefined>(undefined);
  const showNotice = useCallback(
    (tid: string, text: string, tone: Tone) => {
      if (!geo) return;
      const at = placeTokens({ ...bookRef.current.sb, pose: undefined }, bookRef.current.sb.world, geo).get(tid);
      if (!at) return;
      const n = { id: Date.now(), text, tone, x: at.x, y: at.y };
      setNotice(n);
      clearTimeout(noticeTimer.current);
      noticeTimer.current = window.setTimeout(() => setNotice((o) => (o === n ? undefined : o)), 2600);
    },
    [geo],
  );

  // ---------- dragging ----------
  const [live, setLive] = useState<SB | undefined>();
  // Dragology can report a drag state once more after the drop; only listen while the pointer is down.
  const pointerDown = useRef(false);
  // A press and release on a token without moving selects it. (An onClick on
  // the token is unreliable: Dragology can redraw it between down and up.)
  const press = useRef<{ tid: string; x: number; y: number } | undefined>(undefined);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      pointerDown.current = true;
      const g = (e.target as Element | null)?.closest?.('.dr-drag g[id^="tk-"]');
      press.current = g ? { tid: g.id, x: e.clientX, y: e.clientY } : undefined;
    };
    const up = (e: PointerEvent) => {
      pointerDown.current = false;
      const p = press.current;
      press.current = undefined;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 3 && splitToken(bookRef.current.sb.world, p.tid)[0]) api.current.select(p.tid);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
    };
  }, []);
  const onDrag = useCallback((s: SB) => pointerDown.current && setLive(s), []);
  const onDrop = useCallback(
    (s: SB) => {
      setLive(undefined);
      const last = s.last;
      const next: SB = { ...s, last: undefined, hint: undefined, pose: undefined };
      if (last && (last.kind === "step" || last.kind === "time")) {
        bloomDelay.current = last.kind === "step" ? 240 : 0;
        commit({ ...next, sel: nextSel(next.world, next.sel, last.lines) }, last);
      } else {
        setBook((b) => ({ ...b, sb: next }));
        if (last?.kind === "refused" && s.hint) showNotice(s.hint.tokenId, last.reason, last.tone);
      }
    },
    [commit, showNotice],
  );
  const dragging = !!live?.hint;
  const timeDrag = !!live && !live.hint;

  // ---------- hover ----------
  const [hoverState, setHoverState] = useState<{ machine: string; kind: string } | undefined>();
  const [hoverDoor, setHoverDoor] = useState<string | undefined>();
  const hoverTimer = useRef<number | undefined>(undefined);
  const onHoverState = useCallback((h?: { machine: string; kind: string }) => {
    clearTimeout(hoverTimer.current);
    // A little intent before a state opens up, none before it closes.
    if (h) hoverTimer.current = window.setTimeout(() => setHoverState(h), 70);
    else setHoverState(undefined);
  }, []);
  useEffect(() => {
    if (dragging || timeDrag) {
      clearTimeout(hoverTimer.current);
      setHoverState(undefined);
      setHoverDoor(undefined);
    }
  }, [dragging, timeDrag]);

  const [showAllOn, setShowAllOn] = useState(false);
  const [space, setSpace] = useState(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.code === "Space" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        // Space is "show every arrow" here, never "press the focused button".
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        if (!e.repeat) setSpace(true);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        const b = bookRef.current;
        goTo(e.shiftKey ? b.head + 1 : b.head - 1);
      }
    };
    const up = (e: KeyboardEvent) => e.code === "Space" && setSpace(false);
    const blur = () => setSpace(false);
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", blur);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", blur);
    };
  }, [goTo]);

  // ---------- actions ----------
  const spawn = () => {
    const ev = defaultBirthEvent(sb.world, focus);
    if (!ev) return;
    const res = birth(sb, ev);
    if (!res.ok) return;
    bloomDelay.current = 0;
    commit({ ...snap(sb), world: res.world, nextId: sb.nextId + 1, sel: tokenId(res.rowId, machinesOn(sb.world, focus)[0].name) }, { kind: "step", lines: res.lines });
  };
  const toggleGuard = (key: string) => {
    const isOff = sb.off.includes(key);
    const off = isOff ? sb.off.filter((k) => k !== key) : [...sb.off, key];
    bloomDelay.current = 0;
    commit({ ...snap(sb), off, world: norm(sb.world, off) }, { kind: "guard", key, off: !isOff });
  };
  const switchFocus = (t: string) => {
    books.current.set(focus, bookRef.current);
    setFocus(t);
    setBook(books.current.get(t) ?? fresh(scenario, t));
  };
  const clickDoor = (d: PlacedDoor) => {
    if (d.tone === "ok" && d.result) {
      bloomDelay.current = 240;
      commit({ ...snap(sb), world: d.result.world, sel: nextSel(d.result.world, d.tokenId, d.result.last.kind === "step" ? d.result.last.lines : []) }, d.result.last);
    } else if (d.reason) showNotice(d.tokenId, d.reason, d.tone);
  };

  const pathTimers = useRef<number[]>([]);
  const walkTo = (machine: string, kind: string) => {
    const cur = bookRef.current.sb;
    const rowId = rowFor(cur, machine);
    if (!rowId || cur.world.rows[rowId].states[machine]?.kind === kind) return;
    const tid = tokenId(rowId, machine);
    const steps = findPath(cur, rowId, machine, kind);
    pathTimers.current.forEach(clearTimeout);
    if (!steps) {
      showNotice(tid, `No way to ${kind} from here`, "sender");
      return;
    }
    pathTimers.current = steps.map((st, i) =>
      window.setTimeout(() => {
        const now = bookRef.current.sb;
        bloomDelay.current = 240;
        commit({ ...snap(now), world: st.world, sel: tid }, st.last);
      }, 120 + i * 720),
    );
  };

  const api = useRef({ select: (_tid: string) => {} });
  api.current = {
    select: (tid) => {
      bloomDelay.current = 0;
      setBook((b) => ({ ...b, sb: { ...b.sb, sel: tid } }));
    },
  };
  const scene = useMemo(() => (geo ? makeScene(geo) : undefined), [geo]);

  // ---------- what the doors layer shows ----------
  // Mid time-drag the map follows the lever, so a timer door opens as you pass it.
  const shown: SB = timeDrag ? { ...live!, world: live!.scrub > 0 ? viewOf(live!) : live!.world, off: sb.off } : sb;
  const activeTid = dragging ? live!.hint!.tokenId : sb.sel;
  const [activeRow] = activeTid ? splitToken(shown.world, activeTid) : [""];
  // Every machine on the active row opens its doors: an order's payment and its fulfillment are one thing.
  const doorSets: DoorSet[] = [];
  if (geo && activeRow) {
    const row = shown.world.rows[activeRow];
    const at = placeTokens({ ...shown, pose: undefined }, shown.world, geo);
    const lastH = row.history.at(-1);
    for (const [machine, st] of Object.entries(row.states)) {
      const tid = tokenId(activeRow, machine);
      doorSets.push({
        tid,
        key: `${tid}|${st.kind}|${row.history.length}`,
        center: at.get(tid),
        doors: placedDoors(geo, shown, activeRow, machine),
        fired: lastH && lastH.by === "timer" && lastH.machine === machine ? lastH.event : undefined,
      });
    }
  }
  const doors = doorSets.flatMap((x) => x.doors);

  const route = useMemo(() => (hoverState ? routeTo(sb, hoverState.machine, hoverState.kind) : undefined), [hoverState, sb]);

  const hoveredDoor = doors.find((d) => doorId(d) === hoverDoor);
  const aimGuard = dragging && live!.hint!.guard ? `${live!.hint!.machine}.${live!.hint!.guard}` : hoveredDoor?.guard ? `${hoveredDoor.machine}.${hoveredDoor.guard}` : undefined;
  const type = entityType(scenario, focus);
  const showAll = showAllOn || space;

  return (
    <div className="dr">
      <header className="dr-top">
        <div className="dr-tabs">
          {tables.map((t) => (
            <button key={t} className={t === focus ? "on" : ""} onClick={() => switchFocus(t)}>
              {entityType(scenario, t)?.singular ?? t}
            </button>
          ))}
        </div>
        <button className="dr-icon" title={`New ${type?.singular.toLowerCase()}`} onClick={spawn}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <div className="dr-spacer" />
        <button className={`dr-icon ${showAll ? "on" : ""}`} title="Every arrow (hold Space)" aria-pressed={showAll} onClick={() => setShowAllOn(!showAllOn)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="3.5" cy="4" r="1.8" />
            <circle cx="12.5" cy="4" r="1.8" />
            <circle cx="8" cy="12.5" r="1.8" />
            <path d="M5.5 4h5M4.5 5.6l2.4 5.1M11.5 5.6l-2.4 5.1" />
          </svg>
        </button>
        <button className="dr-icon" title="Back (⌘Z)" disabled={book.head <= 0} onClick={() => goTo(book.head - 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 4L2.5 7.5 6 11M3 7.5h6.5a3.5 3.5 0 010 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="dr-icon" title="Forward (⇧⌘Z)" disabled={book.head >= book.entries.length - 1} onClick={() => goTo(book.head + 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M10 4l3.5 3.5L10 11M13 7.5H6.5a3.5 3.5 0 000 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <Info align="right">
          <p><b>Doors are the events you can send right now.</b> Drag the token through one, or onto the state it leads to. Clicking a door works too.</p>
          <p>A struck door is shut by a guard; aim at it to see why. A chain door only opens from another machine. A clock door opens on its own when you pull time past it.</p>
          <p>Hover any state to see the arrows in and out of it and the doors that would get you there. Click it to go. Hold Space to see every arrow.</p>
          <Legend />
        </Info>
      </header>
      <div className="dr-body">
        <div className="dr-canvas" ref={canvas}>
          {geo && (
            <DoorMap
              geo={geo}
              scenario={scenario}
              focus={focus}
              world={shown.world}
              sb={shown}
              doorSets={doorSets}
              bloomDelay={bloomDelay.current}
              hint={live?.hint}
              dragging={dragging}
              hoverState={hoverState}
              onHoverState={dragging || timeDrag ? () => {} : onHoverState}
              onClickState={walkTo}
              hoverDoor={hoverDoor}
              onHoverDoor={setHoverDoor}
              onClickDoor={clickDoor}
              route={route}
              trail={trail}
              notice={notice}
              showAll={showAll}
            />
          )}
          {geo && scene && (
            <div className="dr-drag">
              <DraggableRenderer draggable={scene} state={sb} onDropState={onDrop} onDragState={onDrag} width={size.w} height={size.h} />
            </div>
          )}
        </div>
        <aside className="dr-side">
          <RowCard sb={sb} />
          <Guards sb={sb} tables={related} aim={aimGuard} onToggle={toggleGuard} />
          <Tape book={book} onPick={goTo} />
        </aside>
      </div>
    </div>
  );
}

// ---------- sidebar ----------

function Legend() {
  const items: { kind: SenderKind; label: string }[] = [
    { kind: "person", label: "a person (their role, when there's more than one)" },
    { kind: "server", label: "your server" },
    { kind: "timer", label: "a timer, with its countdown" },
    { kind: "link", label: "another machine" },
  ];
  return (
    <div className="dr-legend">
      {items.map((it) => (
        <div key={it.kind}>
          <svg width="14" height="14" viewBox="-7 -7 14 14">
            <Glyph kind={it.kind} p={0.65} color={it.kind === "timer" ? "#6b5bd6" : "#8b857d"} />
          </svg>
          <span>{it.label}</span>
        </div>
      ))}
    </div>
  );
}

function Info({ children, align }: { children: ReactNode; align?: "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("mousedown", close);
    return () => removeEventListener("mousedown", close);
  }, [open]);
  return (
    <span className="dr-info" ref={ref}>
      <button className={open ? "on" : ""} onClick={() => setOpen(!open)} aria-label="About">
        i
      </button>
      {open && <div className={`dr-pop ${align ?? ""}`}>{children}</div>}
    </span>
  );
}

function RowCard({ sb }: { sb: SB }) {
  const [rowId] = sb.sel ? splitToken(sb.world, sb.sel) : [""];
  const row = sb.world.rows[rowId];
  if (!row) return null;
  return (
    <section className="dr-card">
      <div className="dr-card-head">
        <span className="dr-card-name">{row.name}</span>
        <Info>
          <p>The selected row, as Convex stores it. Each machine's state is one field: a union tagged by <code>kind</code>, holding only that state's data.</p>
        </Info>
      </div>
      <pre className="dr-code">
        {Object.entries(row.states).map(([m, s]) => {
          const field = manifest(sb.world, m).field;
          const data = Object.entries(s.data).map(([k, v]) => `, ${k}: ${typeof v === "number" && v > 1e12 ? "…" : JSON.stringify(v)}`).join("");
          return (
            <div key={m}>
              <span className="k">{field}</span>: {"{ "}kind: <b>"{s.kind}"</b>{data}{" }"}
            </div>
          );
        })}
      </pre>
    </section>
  );
}

function Guards({ sb, tables, aim, onToggle }: { sb: SB; tables: string[]; aim?: string; onToggle: (key: string) => void }) {
  const ms = tables.flatMap((t) => machinesOn(sb.world, t)).filter((m) => guardsOf(m).length);
  return (
    <section className="dr-sec">
      <h3>
        Guards
        <Info>
          <p>Every check a transition makes before it's allowed. Switch one off and its doors shut, as if the check had failed for these rows. Each one's refusal message is behind its ⓘ.</p>
        </Info>
      </h3>
      {!ms.length && <p className="dr-empty">No guards here.</p>}
      {ms.map((m) => (
        <div key={m.name} className="dr-guard-group">
          {ms.length > 1 && <div className="dr-machine">{m.name}</div>}
          {guardsOf(m).map((g) => {
            const key = `${m.name}.${g}`;
            const off = sb.off.includes(key);
            return (
              <div key={key} className={`dr-guard ${aim === key ? "aim" : ""}`}>
                <button className={`dr-switch ${off ? "off" : ""}`} onClick={() => onToggle(key)} aria-label={`${g} ${off ? "off" : "on"}`}>
                  <span />
                </button>
                <span className={`dr-gname ${off ? "off" : ""}`}>{g}</span>
                <Info align="right">
                  <p className="dr-refusal">{m.guards[g]}</p>
                </Info>
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

function Tape({ book, onPick }: { book: Book; onPick: (i: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current?.querySelector(".head");
    el?.scrollIntoView({ block: "nearest" });
  }, [book.head, book.entries.length]);
  return (
    <section className="dr-sec dr-tape-sec">
      <h3>
        Tape
        <Info>
          <p>Every event in order: who sent it, and every row it moved.</p>
          <p>Click any step to go back to just after it. Your next move starts a new branch from there.</p>
        </Info>
      </h3>
      <div className="dr-tape" ref={list}>
        {book.entries.map((e, i) => (
          <button key={e.id} className={`dr-entry ${i === book.head ? "head" : ""} ${i > book.head ? "future" : ""}`} onClick={() => onPick(i)}>
            <EntryBody last={e.last} />
          </button>
        ))}
      </div>
    </section>
  );
}

function LineView({ l, first }: { l: Line; first: boolean }) {
  return (
    <div className={`dr-line ${first ? "" : "linked"}`}>
      {!first && <span className="dr-via">↳</span>}
      <span className="dr-who">{l.name}</span>
      <span className="dr-ev">{l.event}</span>
      <span className="dr-to">→ {l.to}</span>
      {first && <span className="dr-by">{l.by}</span>}
    </div>
  );
}

function EntryBody({ last }: { last: Entry["last"] }) {
  if (last.kind === "step") return <>{last.lines.map((l, i) => <LineView key={i} l={l} first={i === 0} />)}</>;
  if (last.kind === "time")
    return (
      <>
        <div className="dr-line time">
          <span className="dr-ev">◷ +{formatSpan(last.ms)}</span>
          {!last.lines.length && <span className="dr-to">nothing due</span>}
        </div>
        {last.lines.map((l, i) => <LineView key={i} l={l} first={false} />)}
      </>
    );
  if (last.kind === "guard")
    return (
      <div className="dr-line guard">
        <span className={`dr-dot ${last.off ? "off" : ""}`} />
        <span className="dr-ev">{last.key.split(".")[1]}</span>
        <span className="dr-to">{last.off ? "off" : "on"}</span>
      </div>
    );
  return null;
}
