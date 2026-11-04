// Direction 5a, Spotlight: the Sandbox, with the diagram lit like a stage.
// The whole machine keeps its layout but is drawn as a ghost; full strength
// follows the token (its state, its next moves, the step that brought it
// here). Hover a state for its ins and outs and the way there from the token;
// hover an edge for who sends it and what it checks and does. Fog mode hides
// what you haven't reached yet, so a machine can be learned by playing it.
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type MouseEvent as RMouseEvent, type ReactNode } from "react";
import { DraggableRenderer } from "dragology";
import type { Row, Scenario, World } from "../../model/types";
import { entityType, isLinkEvent, machinesOn, manifest, senderOf, stateOf } from "../../model/world";
import { layoutMachine, type Dir, type MachineLayout } from "./layout";
import {
  birth, defaultBirthEvent, findPath, focusTables, formatSpan, guardsOf, norm, relatedTables, tokenId,
  type Last, type Line, type PathStep, type SB,
} from "./sandbox";
import { arrange, makeScene, splitToken, type Api, type Geo } from "./scene";
import { anchorOf, Diagram, hitTest } from "./diagram";
import "./style.css";
import { computeLooks, focalRow, playedRoute, transitionsOf, type Aim, type Hover, type Looks } from "./spotlight";

const paths = new WeakMap<World, Map<string, PathStep[] | undefined>>();
/** findPath, remembered per world, since hovering asks the same question many times. */
function cachedPath(sb: SB, rowId: string, machine: string, kind: string): PathStep[] | undefined {
  let m = paths.get(sb.world);
  if (!m) paths.set(sb.world, (m = new Map()));
  const key = `${rowId}:${machine}:${kind}:${sb.off.join(",")}`;
  if (!m.has(key)) m.set(key, findPath(sb, rowId, machine, kind));
  return m.get(key);
}

type Entry = { id: number; last: Last | { kind: "guard"; key: string; off: boolean }; snap: SB };
type Book = { sb: SB; entries: Entry[]; head: number };

let entryIds = 0;
const snap = (sb: SB): SB => ({ ...sb, drag: undefined, pose: undefined, notice: undefined, last: undefined, scrub: 0 });

function fresh(scenario: Scenario, focus: string): Book {
  const now = Date.UTC(2026, 10, 4, 9, 0, 0);
  const world: World = { scenario, now, rows: {} };
  // Rows of this table belong to one parent (a kid, a customer, a class), so siblings can see each other.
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

export default function Spotlight({ scenario }: { scenario: Scenario }) {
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
  const commit = useCallback((next: SB, last: Entry["last"]) => {
    setBook((b) => {
      const entries = [...b.entries.slice(0, b.head + 1), { id: ++entryIds, last, snap: snap(next) }];
      return { sb: next, entries, head: entries.length - 1 };
    });
  }, []);
  const goTo = useCallback((i: number) => setBook((b) => (i < 0 || i >= b.entries.length ? b : { ...b, head: i, sb: { ...b.entries[i].snap } })), []);

  const noticeTimer = useRef<number | undefined>(undefined);
  // Mid-drag, the aim and the world it would make, so the plain-SVG diagram can light up with it.
  const [preview, setPreview] = useState<{ aim?: Aim; world: World } | undefined>();
  const onDrop = useCallback(
    (s: SB) => {
      setPreview(undefined);
      const { last } = s;
      const next = { ...s, last: undefined, drag: undefined };
      if (last && last.kind !== "none") commit(next, last);
      else setBook((b) => ({ ...b, sb: next }));
      if (s.notice) {
        clearTimeout(noticeTimer.current);
        const n = s.notice;
        noticeTimer.current = window.setTimeout(() => setBook((b) => (b.sb.notice === n ? { ...b, sb: { ...b.sb, notice: undefined } } : b)), 2400);
      }
    },
    [commit],
  );

  // What the canvas is aiming at mid-drag, for the sidebar to echo.
  const [aimGuard, setAimGuard] = useState<string | undefined>();
  const onDrag = useCallback((s: SB) => {
    setPreview((old) => (old && old.world === s.world && old.aim?.aim === s.drag?.aim && old.aim?.tokenId === s.drag?.tokenId ? old : { aim: s.drag, world: s.world }));
    // onDragState sees the drop state, where `pose` is already cleared; `last` survives.
    const g = s.last?.kind === "refused" && s.last.guard ? `${s.last.machine}.${s.last.guard}` : undefined;
    setAimGuard((old) => (old === g ? old : g));
  }, []);
  useEffect(() => {
    // A drop ends the aim.
    setAimGuard(undefined);
    setPreview(undefined);
  }, [book]);

  // ---------- the spotlight ----------
  const [hover, setHover] = useState<Hover | undefined>();
  const [fog, setFog] = useState(() => /[?&]fog\b/.test(location.hash));
  const [peek, setPeek] = useState(false);
  useEffect(() => {
    // Hold ⌥ to see the whole machine at full strength.
    const down = (e: KeyboardEvent) => e.key === "Alt" && setPeek(true);
    const up = (e: KeyboardEvent) => e.key === "Alt" && setPeek(false);
    const blur = () => setPeek(false);
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", blur);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", blur);
    };
  }, []);
  const dragging = !!preview;
  // "How do I get there": the same search a click walks, so the dotted route is one you can really play.
  const played = useMemo(() => {
    if (!geo || dragging || !hover?.kind) return undefined;
    const row = focalRow(sb.world, sb.sel, hover.machine);
    if (!row) return undefined;
    if (row.states[hover.machine]?.kind === hover.kind) return playedRoute(geo, []);
    const steps = cachedPath(sb, row._id, hover.machine, hover.kind);
    return playedRoute(geo, steps ?? []);
  }, [geo, sb, hover, dragging]);
  const looks = useMemo<Looks | undefined>(
    () => (geo ? computeLooks({ sb, view: preview?.world ?? sb.world, geo, aim: preview?.aim, hover: dragging ? undefined : hover, fog, peek, played }) : undefined),
    [geo, sb, preview, hover, dragging, fog, peek, played],
  );
  const pointAt = (e: RPointerEvent | RMouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const sameHover = (a?: Hover, b?: Hover) => a?.machine === b?.machine && a?.kind === b?.kind && a?.edge === b?.edge;
  const onMove = (e: RPointerEvent) => {
    if (!geo || !looks) return;
    const h = e.buttons ? undefined : (() => {
      const { x, y } = pointAt(e);
      return hitTest(geo, looks, x, y);
    })();
    setHover((old) => (sameHover(old, h) ? old : h));
  };
  const onCanvasClick = (e: RMouseEvent) => {
    if (!geo || !looks || (e.target as Element).closest?.("[data-tok]")) return;
    const { x, y } = pointAt(e);
    const h = hitTest(geo, looks, x, y);
    if (h?.kind) api.current.pathTo(h.machine, h.kind);
  };

  // ---------- actions ----------
  const spawn = () => {
    const ev = defaultBirthEvent(sb.world, focus);
    if (!ev) return;
    const res = birth(sb, ev);
    if (!res.ok) return;
    commit({ ...snap(sb), world: res.world, nextId: sb.nextId + 1, sel: tokenId(res.rowId, machinesOn(sb.world, focus)[0].name) }, { kind: "step", lines: res.lines });
  };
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

  const pathTimers = useRef<number[]>([]);
  const api = useRef<Api>({ select: () => {}, pathTo: () => {} });
  api.current = {
    select: (tid) => setBook((b) => ({ ...b, sb: { ...b.sb, sel: tid } })),
    pathTo: (machine, kind) => {
      const cur = bookRef.current.sb;
      // The row the spotlight follows on that machine, so a click walks the route hover showed.
      const rowId = focalRow(cur.world, cur.sel, machine)?._id;
      if (!rowId || cur.world.rows[rowId].states[machine]?.kind === kind) return;
      const tid = tokenId(rowId, machine);
      const steps = cachedPath(cur, rowId, machine, kind);
      pathTimers.current.forEach(clearTimeout);
      if (!steps) {
        setBook((b) => ({ ...b, sb: { ...b.sb, sel: tid, notice: { tokenId: tid, text: `No way to ${kind} from here`, tone: "sender" } } }));
        const t = window.setTimeout(() => setBook((b) => ({ ...b, sb: { ...b.sb, notice: undefined } })), 2200);
        pathTimers.current = [t];
        return;
      }
      pathTimers.current = steps.map((st, i) =>
        window.setTimeout(() => {
          const now = bookRef.current.sb;
          commit({ ...snap(now), world: st.world, sel: tid }, st.last);
        }, 120 + i * 640),
      );
    },
  };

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
  // The same element between renders, so hovering (which re-renders this page) never re-renders Dragology.
  const renderer = useMemo(
    () => (geo && scene ? <DraggableRenderer draggable={scene} state={sb} onDropState={onDrop} onDragState={onDrag} width={size.w} height={size.h} /> : null),
    [geo, scene, sb, onDrop, onDrag, size.w, size.h],
  );
  const type = entityType(scenario, focus);

  return (
    <div className="spx">
      <header className="spx-top">
        <div className="spx-tabs">
          {tables.map((t) => (
            <button key={t} className={t === focus ? "on" : ""} onClick={() => switchFocus(t)}>
              {entityType(scenario, t)?.singular ?? t}
            </button>
          ))}
        </div>
        <button className="spx-icon" title={`New ${type?.singular.toLowerCase()}`} onClick={spawn}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <div className="spx-spacer" />
        <button className={`spx-icon ${fog ? "on" : ""}`} title={fog ? "Fog on: only what you've reached" : "Fog off"} aria-pressed={fog} onClick={() => setFog(!fog)}>
          <svg width="18" height="16" viewBox="0 0 18 16"><path d="M5 12.5h8.2a3 3 0 00.3-6 4.3 4.3 0 00-8.3-.9A3.4 3.4 0 005 12.5z" fill={fog ? "currentColor" : "none"} fillOpacity={0.14} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
        </button>
        <div className="spx-sep" />
        <button className="spx-icon" title="Back (⌘Z)" disabled={book.head <= 0} onClick={() => goTo(book.head - 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 4L2.5 7.5 6 11M3 7.5h6.5a3.5 3.5 0 010 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="spx-icon" title="Forward (⇧⌘Z)" disabled={book.head >= book.entries.length - 1} onClick={() => goTo(book.head + 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M10 4l3.5 3.5L10 11M13 7.5H6.5a3.5 3.5 0 000 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <Info align="right">
          <p><b>A sandbox for {type?.plural.toLowerCase()}.</b> Nothing here touches real data.</p>
          <p>The machine is drawn faint, and lit where the token is: its state, the moves it can make next, and the step that brought it here, with the faint warm line behind it. A dashed ring means the rules refuse; drop there anyway to see why.</p>
          <p>Hover a state to see what leads in (blue) and out, and the numbered way there from the token. Click it and the token walks there. Hover an arrow for who sends it, what it checks and what it does.</p>
          <p>Hold <kbd>⌥</kbd> to see everything. The cloud turns on fog: only what you've reached shows, and the rest appears as you play.</p>
          <p>Drag the <span className="spx-plus">+</span> off a start dot for a new row; pull the clock to let timers fire.</p>
        </Info>
      </header>
      <div className="spx-body">
        <div className={`spx-canvas ${hover?.kind ? "hovering" : ""}`} ref={canvas} onPointerMove={onMove} onPointerLeave={() => setHover(undefined)} onClick={onCanvasClick}>
          {geo && looks && <Diagram geo={geo} scenario={scenario} focus={focus} looks={looks} hover={dragging ? undefined : hover} />}
          {renderer}
          {geo && looks && hover && !dragging && <HoverCard geo={geo} sb={sb} looks={looks} hover={hover} />}
        </div>
        <aside className="spx-side">
          <RowCard sb={sb} />
          <Guards sb={sb} tables={related} aim={aimGuard} onToggle={toggleGuard} />
          <Tape book={book} onPick={goTo} />
        </aside>
      </div>
    </div>
  );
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
    <span className="spx-info" ref={ref}>
      <button className={open ? "on" : ""} onClick={() => setOpen(!open)} aria-label="About">
        i
      </button>
      {open && <div className={`spx-pop ${align ?? ""}`}>{children}</div>}
    </span>
  );
}

function RowCard({ sb }: { sb: SB }) {
  const [rowId] = sb.sel ? splitToken(sb, sb.sel) : [""];
  const row = sb.world.rows[rowId];
  if (!row) return null;
  return (
    <section className="spx-card">
      <div className="spx-card-head">
        <span className="spx-card-name">{row.name}</span>
        <Info>
          <p>The selected row, as Convex stores it. Each machine's state is one field: a union tagged by <code>kind</code>, holding only that state's data.</p>
        </Info>
      </div>
      <pre className="spx-code">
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
    <section className="spx-sec">
      <h3>
        Guards
        <Info>
          <p>Every check a transition makes before it's allowed. Switch one off and it refuses, as if the check had failed for these rows. Each one's refusal message is behind its ⓘ.</p>
        </Info>
      </h3>
      {!ms.length && <p className="spx-empty">No guards here.</p>}
      {ms.map((m) => (
        <div key={m.name} className="spx-guard-group">
          {ms.length > 1 && <div className="spx-machine">{m.name}</div>}
          {guardsOf(m).map((g) => {
            const key = `${m.name}.${g}`;
            const off = sb.off.includes(key);
            return (
              <div key={key} className={`spx-guard ${aim === key ? "aim" : ""}`}>
                <button className={`spx-switch ${off ? "off" : ""}`} onClick={() => onToggle(key)} aria-label={`${g} ${off ? "off" : "on"}`}>
                  <span />
                </button>
                <span className={`spx-gname ${off ? "off" : ""}`}>{g}</span>
                <Info align="right">
                  <p className="spx-refusal">{m.guards[g]}</p>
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
    <section className="spx-sec spx-tape-sec">
      <h3>
        Tape
        <Info>
          <p>Every event in order: who sent it, and every row it moved. Refusals are kept too.</p>
          <p>Click any step to go back to just after it. Your next move starts a new branch from there.</p>
        </Info>
      </h3>
      <div className="spx-tape" ref={list}>
        {book.entries.map((e, i) => (
          <button key={e.id} className={`spx-entry ${i === book.head ? "head" : ""} ${i > book.head ? "future" : ""}`} onClick={() => onPick(i)}>
            <EntryBody last={e.last} />
          </button>
        ))}
      </div>
    </section>
  );
}

function LineView({ l, first }: { l: Line; first: boolean }) {
  return (
    <div className={`spx-line ${first ? "" : "linked"}`}>
      {!first && <span className="spx-via">↳</span>}
      <span className="spx-who">{l.name}</span>
      <span className="spx-ev">{l.event}</span>
      <span className="spx-to">→ {l.to}</span>
      {first && <span className="spx-by">{l.by}</span>}
    </div>
  );
}

function EntryBody({ last }: { last: Entry["last"] }) {
  if (last.kind === "step") return <>{last.lines.map((l, i) => <LineView key={i} l={l} first={i === 0} />)}</>;
  if (last.kind === "time")
    return (
      <>
        <div className="spx-line time">
          <span className="spx-ev">◷ +{formatSpan(last.ms)}</span>
          {!last.lines.length && <span className="spx-to">nothing due</span>}
        </div>
        {last.lines.map((l, i) => <LineView key={i} l={l} first={false} />)}
      </>
    );
  if (last.kind === "refused")
    return (
      <>
        <div className="spx-line refused">
          <span className="spx-who">{last.name}</span>
          <span className="spx-ev">{last.event ?? "?"}</span>
          <span className="spx-no">⊘</span>
        </div>
        <div className={`spx-reason ${last.tone}`}>{last.reason}</div>
      </>
    );
  if (last.kind === "guard")
    return (
      <div className="spx-line guard">
        <span className={`spx-dot ${last.off ? "off" : ""}`} />
        <span className="spx-ev">{last.key.split(".")[1]}</span>
        <span className="spx-to">{last.off ? "off" : "on"}</span>
      </div>
    );
  return null;
}

// ---------- hover card ----------

/**
 * Over an edge: each event on it, who sends it, its guards (live, with the
 * message each refuses with), its effect and its links. Over a state the
 * token can't enter: why not. Pinned above (or below) what it's about.
 */
function HoverCard({ geo, sb, looks, hover }: { geo: Geo; sb: SB; looks: Looks; hover: Hover }) {
  const at = anchorOf(geo, hover);
  if (!at) return null;
  const m = manifest(sb.world, hover.machine);
  let body: ReactNode;
  if (hover.kind) {
    const n = looks[hover.machine]?.nodes[hover.kind];
    if (!n?.next || n.next === "ok" || !n.reason) return null;
    const icon = n.next === "timer" ? "◷" : n.next === "sender" ? "↗" : "⊘";
    body = (
      <div className={`spx-hc-why ${n.next}`}>
        <span>{icon}</span>
        <span>{n.reason}</span>
      </div>
    );
  } else {
    const e = geo.panels.find((p) => p.machine === hover.machine)?.layout.edges.find((x) => x.id === hover.edge);
    if (!e) return null;
    const ts = transitionsOf(m, e);
    body = ts.map((t, i) => {
      const by = senderOf(m, t.event, t.from);
      const timer = by === "timer" ? stateOf(m, t.from)?.timers.find((x) => x.event === t.event) : undefined;
      return (
        <div key={i} className="spx-tr">
          <div className="spx-tr-head">
            <span className="spx-tr-ev">{t.event}</span>
            <span className={`spx-tr-by ${timer ? "timer" : ""}`}>
              {timer ? (timer.after !== undefined ? `◷ after ${formatSpan(timer.after)}` : `◷ at ${timer.at}`) : isLinkEvent(sb.world, m, t.event) ? `↗ ${by}` : by}
            </span>
          </div>
          {t.order && t.order.of > 1 && (
            <div className="spx-tr-row">
              <span className="spx-tr-ic">#</span>
              <span>tried {t.order.index + 1} of {t.order.of}</span>
            </div>
          )}
          {t.guards.map((g) => {
            const off = sb.off.includes(`${m.name}.${g}`);
            return (
              <div key={g} className="spx-tr-row">
                <span className={`spx-tr-dot ${off ? "off" : ""}`} />
                <span>
                  <code>{g}</code> <span className={`spx-tr-msg ${off ? "off" : ""}`}>{off ? m.guards[g] : ""}</span>
                </span>
              </div>
            );
          })}
          {t.effect && (
            <div className="spx-tr-row">
              <span className="spx-tr-ic">ƒ</span>
              <code>{t.effect}</code>
            </div>
          )}
          {t.sends.map((s, j) => (
            <div key={`s${j}`} className="spx-tr-row">
              <span className="spx-tr-ic">↗</span>
              <span>
                <code>{s.event}</code> to {s.machine}
              </span>
            </div>
          ))}
          {t.creates.map((c, j) => (
            <div key={`c${j}`} className="spx-tr-row">
              <span className="spx-tr-ic">+</span>
              <span>
                new {c.machine}, <code>{c.event}</code>
              </span>
            </div>
          ))}
        </div>
      );
    });
  }
  // An edge's card sits beside its label (the arrow stays in view); a state's sits above it.
  if (at.side) {
    const right = at.side.right + 300 < geo.W;
    return (
      <div className={`spx-hc ${right ? "side-r" : "side-l"}`} style={{ left: right ? at.side.right : at.side.left, top: Math.max(70, Math.min(geo.H - 160, at.y)) }}>
        {body}
      </div>
    );
  }
  const below = at.y < 120;
  const x = Math.max(160, Math.min(geo.W - 160, at.x));
  return (
    <div className={`spx-hc ${below ? "below" : ""}`} style={{ left: x, top: below ? at.below + 10 : at.y - 10 }}>
      {body}
    </div>
  );
}
