// Direction 4, Sandbox: a playground for one entity's lifecycle. Spawn a row,
// drag its token between states, flip guards off, pull time forward, and
// rewind the tape to try another branch. Works from the manifests alone.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DraggableRenderer } from "dragology";
import type { Row, Scenario, World } from "../../model/types";
import { entityType, machinesOn, manifest, stateOf } from "../../model/world";
import { layoutMachine, type Dir, type MachineLayout } from "./layout";
import {
  birth, defaultBirthEvent, findPath, focusTables, formatSpan, guardsOf, norm, relatedTables, tokenId,
  type Last, type Line, type SB,
} from "./sandbox";
import { arrange, makeScene, splitToken, StaticDiagram, type Api } from "./scene";
import "./style.css";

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

export default function Sandbox({ scenario }: { scenario: Scenario }) {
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
  const onDrop = useCallback(
    (s: SB) => {
      const { last } = s;
      const next = { ...s, last: undefined };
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
    // onDragState sees the drop state, where `pose` is already cleared; `last` survives.
    const g = s.last?.kind === "refused" && s.last.guard ? `${s.last.machine}.${s.last.guard}` : undefined;
    setAimGuard((old) => (old === g ? old : g));
  }, []);
  useEffect(() => {
    // A drop ends the aim.
    setAimGuard(undefined);
  }, [book]);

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
      const [selRow, selMachine] = cur.sel ? splitToken(cur, cur.sel) : ["", ""];
      const rows = Object.values(cur.world.rows).filter((r) => r.states[machine] && !stateOf(manifest(cur.world, machine), r.states[machine].kind)?.final);
      const rowId = selMachine === machine && cur.world.rows[selRow] ? selRow : rows.sort((a, b) => b.createdAt - a.createdAt)[0]?._id;
      if (!rowId || cur.world.rows[rowId].states[machine]?.kind === kind) return;
      const tid = tokenId(rowId, machine);
      const steps = findPath(cur, rowId, machine, kind);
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
  const type = entityType(scenario, focus);

  return (
    <div className="sbx">
      <header className="sbx-top">
        <div className="sbx-tabs">
          {tables.map((t) => (
            <button key={t} className={t === focus ? "on" : ""} onClick={() => switchFocus(t)}>
              {entityType(scenario, t)?.singular ?? t}
            </button>
          ))}
        </div>
        <button className="sbx-icon" title={`New ${type?.singular.toLowerCase()}`} onClick={spawn}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <div className="sbx-spacer" />
        <button className="sbx-icon" title="Back (⌘Z)" disabled={book.head <= 0} onClick={() => goTo(book.head - 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 4L2.5 7.5 6 11M3 7.5h6.5a3.5 3.5 0 010 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="sbx-icon" title="Forward (⇧⌘Z)" disabled={book.head >= book.entries.length - 1} onClick={() => goTo(book.head + 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M10 4l3.5 3.5L10 11M13 7.5H6.5a3.5 3.5 0 000 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <Info align="right">
          <p><b>A sandbox for {type?.plural.toLowerCase()}.</b> Nothing here touches real data, and no step asks you to confirm.</p>
          <p>Drag a token to a state to send the event that leads there. A dashed ring means the rules refuse; drop there anyway to see why. Drag the <span className="sbx-plus">+</span> off a start dot to make a new row.</p>
          <p>Click a state to have the token find its own way there.</p>
          <p>Pull the clock along the bottom to let timers fire. It springs back once they have.</p>
        </Info>
      </header>
      <div className="sbx-body">
        <div className="sbx-canvas" ref={canvas}>
          {geo && <StaticDiagram geo={geo} scenario={scenario} focus={focus} />}
          {geo && scene && <DraggableRenderer draggable={scene} state={sb} onDropState={onDrop} onDragState={onDrag} width={size.w} height={size.h} />}
        </div>
        <aside className="sbx-side">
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
    <span className="sbx-info" ref={ref}>
      <button className={open ? "on" : ""} onClick={() => setOpen(!open)} aria-label="About">
        i
      </button>
      {open && <div className={`sbx-pop ${align ?? ""}`}>{children}</div>}
    </span>
  );
}

function RowCard({ sb }: { sb: SB }) {
  const [rowId] = sb.sel ? splitToken(sb, sb.sel) : [""];
  const row = sb.world.rows[rowId];
  if (!row) return null;
  return (
    <section className="sbx-card">
      <div className="sbx-card-head">
        <span className="sbx-card-name">{row.name}</span>
        <Info>
          <p>The selected row, as Convex stores it. Each machine's state is one field: a union tagged by <code>kind</code>, holding only that state's data.</p>
        </Info>
      </div>
      <pre className="sbx-code">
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
    <section className="sbx-sec">
      <h3>
        Guards
        <Info>
          <p>Every check a transition makes before it's allowed. Switch one off and it refuses, as if the check had failed for these rows. Each one's refusal message is behind its ⓘ.</p>
        </Info>
      </h3>
      {!ms.length && <p className="sbx-empty">No guards here.</p>}
      {ms.map((m) => (
        <div key={m.name} className="sbx-guard-group">
          {ms.length > 1 && <div className="sbx-machine">{m.name}</div>}
          {guardsOf(m).map((g) => {
            const key = `${m.name}.${g}`;
            const off = sb.off.includes(key);
            return (
              <div key={key} className={`sbx-guard ${aim === key ? "aim" : ""}`}>
                <button className={`sbx-switch ${off ? "off" : ""}`} onClick={() => onToggle(key)} aria-label={`${g} ${off ? "off" : "on"}`}>
                  <span />
                </button>
                <span className={`sbx-gname ${off ? "off" : ""}`}>{g}</span>
                <Info align="right">
                  <p className="sbx-refusal">{m.guards[g]}</p>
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
    <section className="sbx-sec sbx-tape-sec">
      <h3>
        Tape
        <Info>
          <p>Every event in order: who sent it, and every row it moved. Refusals are kept too.</p>
          <p>Click any step to go back to just after it. Your next move starts a new branch from there.</p>
        </Info>
      </h3>
      <div className="sbx-tape" ref={list}>
        {book.entries.map((e, i) => (
          <button key={e.id} className={`sbx-entry ${i === book.head ? "head" : ""} ${i > book.head ? "future" : ""}`} onClick={() => onPick(i)}>
            <EntryBody last={e.last} />
          </button>
        ))}
      </div>
    </section>
  );
}

function LineView({ l, first }: { l: Line; first: boolean }) {
  return (
    <div className={`sbx-line ${first ? "" : "linked"}`}>
      {!first && <span className="sbx-via">↳</span>}
      <span className="sbx-who">{l.name}</span>
      <span className="sbx-ev">{l.event}</span>
      <span className="sbx-to">→ {l.to}</span>
      {first && <span className="sbx-by">{l.by}</span>}
    </div>
  );
}

function EntryBody({ last }: { last: Entry["last"] }) {
  if (last.kind === "step") return <>{last.lines.map((l, i) => <LineView key={i} l={l} first={i === 0} />)}</>;
  if (last.kind === "time")
    return (
      <>
        <div className="sbx-line time">
          <span className="sbx-ev">◷ +{formatSpan(last.ms)}</span>
          {!last.lines.length && <span className="sbx-to">nothing due</span>}
        </div>
        {last.lines.map((l, i) => <LineView key={i} l={l} first={false} />)}
      </>
    );
  if (last.kind === "refused")
    return (
      <>
        <div className="sbx-line refused">
          <span className="sbx-who">{last.name}</span>
          <span className="sbx-ev">{last.event ?? "?"}</span>
          <span className="sbx-no">⊘</span>
        </div>
        <div className={`sbx-reason ${last.tone}`}>{last.reason}</div>
      </>
    );
  if (last.kind === "guard")
    return (
      <div className="sbx-line guard">
        <span className={`sbx-dot ${last.off ? "off" : ""}`} />
        <span className="sbx-ev">{last.key.split(".")[1]}</span>
        <span className="sbx-to">{last.off ? "off" : "on"}</span>
      </div>
    );
  return null;
}
