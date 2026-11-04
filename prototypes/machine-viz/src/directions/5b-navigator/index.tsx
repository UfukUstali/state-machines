// Direction 5b, Navigator: focus and context. The diagram isn't drawn as a
// fixed graph. Each machine is a lane laid out around where its token is: the
// current state in the middle, where it can go next fanned out to the right,
// where it came from trailing off to the left, and the whole machine folded
// into a corner map. Moving the token slides the whole picture along.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DraggableRenderer } from "dragology";
import type { Row, Scenario, World } from "../../model/types";
import { entityType, machinesOn, manifest } from "../../model/world";
import { layoutMachine, type MachineLayout } from "./layout";
import { birth, defaultBirthEvent, findPath, focusTables, formatSpan, guardsOf, norm, tokenId, type Last, type Line, type SB } from "./nav";
import { arrange, C, HEAD, makeScene, rowFor, type Api, type Geo } from "./scene";
import { Minimap } from "./minimap";
import "./style.css";

type Entry = { id: number; last: Last | { kind: "guard"; key: string; off: boolean }; snap: SB };
type Book = { sb: SB; entries: Entry[]; head: number };

let entryIds = 0;
const snap = (sb: SB): SB => ({ ...sb, drag: undefined, pose: undefined, notice: undefined, last: undefined, look: undefined, scrub: 0 });

function fresh(scenario: Scenario, focus: string): Book {
  const now = Date.UTC(2026, 10, 4, 9, 0, 0);
  const world: World = { scenario, now, rows: {} };
  // Rows of this table belong to one parent (a kid, a customer, a class), so links can find siblings.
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

export default function Navigator({ scenario }: { scenario: Scenario }) {
  const tables = useMemo(() => focusTables(scenario), [scenario]);
  const [focus, setFocus] = useState(tables[0]);
  const books = useRef(new Map<string, Book>());
  const [book, setBook] = useState<Book>(() => fresh(scenario, tables[0]));
  const bookRef = useRef(book);
  bookRef.current = book;
  const sb = book.sb;

  const [layouts, setLayouts] = useState<Record<string, MachineLayout[]>>({});
  useEffect(() => {
    let live = true;
    Promise.all(scenario.manifests.map(async (m) => [m.name, [await layoutMachine(m, scenario.id, "RIGHT"), await layoutMachine(m, scenario.id, "DOWN")] as MachineLayout[]] as const)).then(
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
  const geo = useMemo(() => (size.w > 300 && size.h > 200 ? arrange(scenario, focus, size.w, size.h) : undefined), [scenario, focus, size.w, size.h]);

  // ---------- the tape ----------
  // The state Dragology settles on is stored as is: a fresh object would make
  // it spring again and cut the slide short.
  const commit = useCallback((next: SB, last: Entry["last"]) => {
    setBook((b) => {
      const entries = [...b.entries.slice(0, b.head + 1), { id: ++entryIds, last, snap: snap(next) }];
      return { sb: next, entries, head: entries.length - 1 };
    });
  }, []);
  const goTo = useCallback((i: number) => setBook((b) => (i < 0 || i >= b.entries.length ? b : { ...b, head: i, sb: { ...b.entries[i].snap } })), []);

  const noticeTimer = useRef<number | undefined>(undefined);
  const onDrop = useCallback(
    (s: SB) => {
      // A no-op setState (a hover that changed nothing) hands back the same state: nothing to record.
      if (s === bookRef.current.sb) return;
      if (s.last && s.last.kind !== "none") commit(s, s.last);
      else setBook((b) => ({ ...b, sb: s }));
      if (s.notice) {
        clearTimeout(noticeTimer.current);
        const n = s.notice;
        noticeTimer.current = window.setTimeout(() => setBook((b) => (b.sb.notice === n ? { ...b, sb: { ...b.sb, notice: undefined } } : b)), 2600);
      }
    },
    [commit],
  );

  const [aimGuard, setAimGuard] = useState<string | undefined>();
  const onDrag = useCallback((s: SB) => {
    const g = s.last?.kind === "refused" && s.last.guard ? `${s.last.machine}.${s.last.guard}` : undefined;
    setAimGuard((old) => (old === g ? old : g));
  }, []);
  useEffect(() => setAimGuard(undefined), [book]);

  const toggleGuard = (key: string) => {
    const isOff = sb.off.includes(key);
    const off = isOff ? sb.off.filter((k) => k !== key) : [...sb.off, key];
    commit({ ...snap(sb), off, world: norm(sb.world, off) }, { kind: "guard", key, off: !isOff });
  };
  const switchFocus = (t: string) => {
    books.current.set(focus, bookRef.current);
    setFocus(t);
    setBook(books.current.get(t) ?? fresh(scenario, t));
  };

  // ---------- travelling to a state picked on the map ----------
  const [route, setRoute] = useState<{ slot: string; kinds: string[] } | undefined>();
  const pathTimers = useRef<number[]>([]);
  const api = useRef<Api>({ pathTo: () => {} });
  const dragging = useRef(false);
  api.current.dragging = () => dragging.current;
  api.current.pathTo = (slotKey, kind) => {
    const slot = geo?.slots.find((s) => s.key === slotKey);
    const cur = bookRef.current.sb;
    const row = slot && rowFor(cur.world, slot);
    if (!slot || !row || row.states[slot.machine].kind === kind) return;
    const tid = tokenId(row._id, slot.machine);
    const steps = findPath(cur, row._id, slot.machine, kind);
    pathTimers.current.forEach(clearTimeout);
    if (!steps) {
      setBook((b) => ({ ...b, sb: { ...b.sb, notice: { tokenId: tid, text: `No way to ${kind} from here`, tone: "sender" } } }));
      pathTimers.current = [window.setTimeout(() => setBook((b) => ({ ...b, sb: { ...b.sb, notice: undefined } })), 2400)];
      return;
    }
    const kinds = [row.states[slot.machine].kind, ...steps.map((st) => st.world.rows[row._id]?.states[slot.machine]?.kind ?? "")];
    setRoute({ slot: slotKey, kinds: kinds.filter((k, i) => k && k !== kinds[i - 1]) });
    pathTimers.current = [
      ...steps.map((st, i) =>
        window.setTimeout(() => {
          const next: SB = { ...snap(bookRef.current.sb), world: st.world, last: st.last };
          // Through Dragology, so each step slides like a drop does.
          if (api.current.setState) api.current.setState(next, { transition: { easing: "cubic-out", duration: 520 } });
          else commit(next, st.last);
        }, 160 + i * 760),
      ),
      window.setTimeout(() => setRoute(undefined), 160 + steps.length * 760 + 600),
    ];
  };
  useEffect(() => () => pathTimers.current.forEach(clearTimeout), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      const b = bookRef.current;
      goTo(e.shiftKey ? b.head + 1 : b.head - 1);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [goTo]);

  const scene = useMemo(() => (geo ? makeScene(geo, api) : undefined), [geo]);
  const type = entityType(scenario, focus);
  // The lanes a committed step moved by a link light up briefly.
  const head = book.entries[book.head];
  const lit = head?.last.kind === "step" || head?.last.kind === "time" ? new Set(head.last.lines.filter((l) => l.linked || head.last.kind === "time").map((l) => l.machine)) : new Set<string>();

  return (
    <div className="nv">
      <header className="nv-top">
        <div className="nv-tabs">
          {tables.map((t) => (
            <button key={t} className={t === focus ? "on" : ""} onClick={() => switchFocus(t)}>
              {entityType(scenario, t)?.singular ?? t}
            </button>
          ))}
        </div>
        <div className="nv-spacer" />
        <button className="nv-icon" title="Back (⌘Z)" disabled={book.head <= 0} onClick={() => goTo(book.head - 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 4L2.5 7.5 6 11M3 7.5h6.5a3.5 3.5 0 010 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="nv-icon" title="Forward (⇧⌘Z)" disabled={book.head >= book.entries.length - 1} onClick={() => goTo(book.head + 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M10 4l3.5 3.5L10 11M13 7.5H6.5a3.5 3.5 0 000 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <Info align="right">
          <p><b>A {type?.singular.toLowerCase()}'s life, one step at a time.</b> The middle is where it is now. On the right, where it can go next, each with the event that takes it there and who sends it.</p>
          <p>Drag the token onto a next step (or click it) and the picture moves along. Dashed steps are refused: hover one to see why, or drop there anyway.</p>
          <p>Hover the map in the corner for the whole machine. Click a state on it and the token finds its own way there.</p>
          <p>Pull the clock along the bottom to let timers fire.</p>
        </Info>
      </header>
      <div className="nv-body">
        <div className="nv-canvas" ref={canvas}>
          {geo && <Lanes geo={geo} sb={sb} lit={lit} flash={head?.id ?? 0} />}
          {geo && scene && <DraggableRenderer draggable={scene} state={sb} onDropState={onDrop} onDragState={onDrag} onDragStatus={(st) => (dragging.current = st.type === "dragging")} width={size.w} height={size.h} />}
          {geo &&
            geo.slots.map((sl) =>
              layouts[sl.machine] ? (
                <Minimap
                  key={sl.key}
                  layouts={layouts[sl.machine]}
                  m={manifest(scenario, sl.machine)}
                  row={rowFor(sb.world, sl)}
                  route={route?.slot === sl.key ? route.kinds : undefined}
                  x={size.w - sl.x - sl.w + 8}
                  y={sl.y + 8}
                  small={!sl.main || sl.h < 260}
                  onPick={(k) => api.current.pathTo(sl.key, k)}
                />
              ) : null,
            )}
        </div>
        <aside className="nv-side">
          <Guards sb={sb} tables={[...new Set(geo?.slots.map((s) => s.table) ?? [focus])]} aim={aimGuard} onToggle={toggleGuard} />
          <Tape book={book} onPick={goTo} />
        </aside>
      </div>
    </div>
  );
}

// ---------- lanes: the quiet frame behind the canvas ----------

function Lanes({ geo, sb, lit, flash }: { geo: Geo; sb: SB; lit: Set<string>; flash: number }) {
  return (
    <svg width={geo.W} height={geo.H} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      <rect width={geo.W} height={geo.H} fill={C.paper} />
      {geo.slots.map((sl, i) => {
        const row = rowFor(sb.world, sl);
        // A second machine on the same row doesn't repeat the row's name.
        const sameRow = i > 0 && geo.slots[i - 1].table === sl.table;
        const type = entityType(sb.world, sl.table);
        return (
          <g key={sl.key} transform={`translate(${sl.x},${sl.y})`}>
            <rect width={sl.w} height={sl.h} rx={14} fill={sl.main ? C.panel : "#fbfaf8"} stroke={C.frame} />
            {lit.has(sl.machine) && <rect key={flash} className="nv-flash" width={sl.w} height={sl.h} rx={14} fill="none" stroke={C.ok} strokeWidth={1.5} />}
            <text x={16} y={HEAD - 8} fontSize={sl.main ? 14 : 12.5} fontWeight={650} fill={row ? C.text : C.faint}>
              {sameRow ? "" : (row?.name ?? type?.singular ?? sl.table)}
              <tspan dx={sameRow ? 0 : 8} fontSize={11} fontWeight={400} fontFamily='ui-monospace, "SF Mono", Menlo, monospace' fill={C.muted}>
                {sl.machine}
              </tspan>
            </text>
            {!row && (
              <text x={sl.w * 0.4} y={sl.h / 2 + 10} textAnchor="middle" fontSize={12} fill={C.faint}>
                {makerOf(sb.world, sl.machine) ? `${makerOf(sb.world, sl.machine)} makes one` : "none yet"}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/** The event that creates rows on this machine, so an empty lane can say how to fill it. */
function makerOf(world: World, machine: string): string | undefined {
  return world.scenario.manifests.flatMap((m) => m.transitions).find((t) => t.creates.some((c) => c.machine === machine))?.event;
}

// ---------- sidebar ----------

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
    <span className="nv-info" ref={ref}>
      <button className={open ? "on" : ""} onClick={() => setOpen(!open)} aria-label="About">
        i
      </button>
      {open && <div className={`nv-pop ${align ?? ""}`}>{children}</div>}
    </span>
  );
}

function Guards({ sb, tables, aim, onToggle }: { sb: SB; tables: string[]; aim?: string; onToggle: (key: string) => void }) {
  const ms = tables.flatMap((t) => machinesOn(sb.world, t)).filter((m) => guardsOf(m).length);
  return (
    <section className="nv-sec">
      <h3>
        Guards
        <Info>
          <p>Every check a step makes before it's allowed. Switch one off and it refuses, as if the check had failed. Each one's refusal message is behind its ⓘ.</p>
        </Info>
      </h3>
      {!ms.length && <p className="nv-empty">No guards here.</p>}
      {ms.map((m) => (
        <div key={m.name} className="nv-guard-group">
          {ms.length > 1 && <div className="nv-machine">{m.name}</div>}
          {guardsOf(m).map((g) => {
            const key = `${m.name}.${g}`;
            const off = sb.off.includes(key);
            return (
              <div key={key} className={`nv-guard ${aim === key ? "aim" : ""}`}>
                <button className={`nv-switch ${off ? "off" : ""}`} onClick={() => onToggle(key)} aria-label={`${g} ${off ? "off" : "on"}`}>
                  <span />
                </button>
                <span className={`nv-gname ${off ? "off" : ""}`}>{g}</span>
                <Info align="right">
                  <p className="nv-refusal">{m.guards[g]}</p>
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
    list.current?.querySelector(".head")?.scrollIntoView({ block: "nearest" });
  }, [book.head, book.entries.length]);
  return (
    <section className="nv-sec nv-tape-sec">
      <h3>
        Tape
        <Info>
          <p>Every event in order: who sent it, and every row it moved. Refusals are kept too.</p>
          <p>Click any step to go back to just after it. Your next move starts a new branch from there.</p>
        </Info>
      </h3>
      <div className="nv-tape" ref={list}>
        {book.entries.map((e, i) => (
          <button key={e.id} className={`nv-entry ${i === book.head ? "head" : ""} ${i > book.head ? "future" : ""}`} onClick={() => onPick(i)}>
            <EntryBody last={e.last} />
          </button>
        ))}
      </div>
    </section>
  );
}

function LineView({ l, first }: { l: Line; first: boolean }) {
  return (
    <div className={`nv-line ${first ? "" : "linked"}`}>
      {!first && <span className="nv-via">↳</span>}
      <span className="nv-who">{l.name}</span>
      <span className="nv-ev">{l.event}</span>
      <span className="nv-to">→ {l.to}</span>
      {first && <span className="nv-by">{l.by}</span>}
    </div>
  );
}

function EntryBody({ last }: { last: Entry["last"] }) {
  if (last.kind === "step") return <>{last.lines.map((l, i) => <LineView key={i} l={l} first={i === 0} />)}</>;
  if (last.kind === "time")
    return (
      <>
        <div className="nv-line time">
          <span className="nv-ev">◷ +{formatSpan(last.ms)}</span>
          {!last.lines.length && <span className="nv-to">nothing due</span>}
        </div>
        {last.lines.map((l, i) => <LineView key={i} l={l} first={false} />)}
      </>
    );
  if (last.kind === "refused")
    return (
      <>
        <div className="nv-line refused">
          <span className="nv-who">{last.name}</span>
          <span className="nv-ev">{last.event ?? "?"}</span>
          <span className="nv-no">⊘</span>
        </div>
        <div className={`nv-reason ${last.tone}`}>{last.reason}</div>
      </>
    );
  if (last.kind === "guard")
    return (
      <div className="nv-line guard">
        <span className={`nv-dot ${last.off ? "off" : ""}`} />
        <span className="nv-ev">{last.key.split(".")[1]}</span>
        <span className="nv-to">{last.off ? "off" : "on"}</span>
      </div>
    );
  return null;
}
