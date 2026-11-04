// Direction 2, "Entity dossier": the app as the things a person names. An
// index of the key entities, each with a small state signature, and a page
// per entity where every machine on it is drawn as a metro line with its
// history on it, and its token can be dragged to the next station.

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { EntityType, Row, Scenario, World } from "../../model/types";
import { advance, childrenOf, createWorld, entityType, machinesOn, parentOf, rowsOf } from "../../model/world";
import { Canvas, type CanvasState, type Page } from "./canvas";
import { layoutLine, words, type LineLayout } from "./layout";
import { colourOf, diff, nextTimer, short, stableIds } from "./trace";
import "./style.css";

// ---------- routing: the page lives in the hash, beside the shell's own params ----------

function readPage(): Page {
  const q = new URLSearchParams(location.hash.split("?")[1] ?? "");
  const atParam = q.get("at");
  if (!atParam) return { kind: "index" };
  if (atParam.startsWith("table:")) return { kind: "table", table: atParam.slice(6) };
  return { kind: "row", id: atParam };
}
function writePage(p: Page) {
  const [path, query] = location.hash.split("?");
  const q = new URLSearchParams(query ?? "");
  if (p.kind === "index") q.delete("at");
  else q.set("at", p.kind === "table" ? `table:${p.table}` : p.id);
  location.hash = `${path}?${q.toString().replace(/=(&|$)/g, "$1")}`;
}

export default function EntityDossier({ scenario }: { scenario: Scenario }) {
  const [canvas, setCanvas] = useState<CanvasState>(() => ({ world: stableIds(createWorld(scenario)), pending: null, drag: null, hint: null, flash: null }));
  const [page, setPage] = useState<Page>(readPage);
  const [playing, setPlaying] = useState(false);
  const dragging = useRef(false);
  const world = canvas.world;

  useEffect(() => {
    const on = () => setPage(readPage());
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  const step = useCallback((ms: number) => {
    setCanvas((c) => {
      if (c.pending || dragging.current) return c;
      const next = advance(c.world, ms);
      const moved = diff(c.world, next);
      return { ...c, world: next, flash: moved.length ? { moved, at: Date.now() } : c.flash };
    });
  }, []);
  useEffect(() => {
    if (!playing) return;
    const id = setInterval(() => step(500), 500);
    return () => clearInterval(id);
  }, [playing, step]);
  // A flash (the pulse on what just moved) lasts a moment.
  useEffect(() => {
    if (!canvas.flash) return;
    const at = canvas.flash.at;
    const id = setTimeout(() => setCanvas((c) => (c.flash?.at === at ? { ...c, flash: null } : c)), 1700);
    return () => clearTimeout(id);
  }, [canvas.flash]);

  const go = (p: Page) => {
    if (canvas.pending) setCanvas({ ...canvas, world: canvas.pending.before, pending: null });
    writePage(p);
    setPage(p);
    window.scrollTo(0, 0);
  };
  const next = nextTimer(world);
  const clock = (
    <div className="dz-clock">
      <span className="dz-num" title="The simulated clock">
        {new Date(world.now).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}
      </span>
      <button className="dz-icon" onClick={() => setPlaying(!playing)} title={playing ? "Pause the clock" : "Run the clock"} aria-label="Play">
        {playing ? (
          <svg width="14" height="14" viewBox="0 0 14 14">
            <rect x="3" y="2.5" width="2.6" height="9" rx="1" fill="currentColor" />
            <rect x="8.4" y="2.5" width="2.6" height="9" rx="1" fill="currentColor" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 14 14">
            <path d="M4,2.5 L11.5,7 L4,11.5 Z" fill="currentColor" />
          </svg>
        )}
      </button>
      <button className="dz-icon" disabled={!next} onClick={() => next && step(Math.max(0, next.dueAt - world.now))} title={next ? `Jump to the next timer: ${next.event} on ${world.rows[next.rowId].name}, in ${short(next.dueAt - world.now)}` : "No timers running"} aria-label="Next timer">
        <svg width="14" height="14" viewBox="0 0 14 14">
          <path d="M2.5,2.5 L8,7 L2.5,11.5 Z" fill="currentColor" />
          <rect x="9" y="2.5" width="2.4" height="9" rx="1" fill="currentColor" />
        </svg>
      </button>
    </div>
  );

  return (
    <div className="dossier">
      <header className="dz-top">
        <Crumbs world={world} page={page} go={go} />
        {clock}
      </header>
      {page.kind === "index" ? (
        <IndexPage world={world} go={go} />
      ) : (
        <EntityPage world={world} page={page} canvas={canvas} setCanvas={setCanvas} go={go} onDragging={(on) => (dragging.current = on)} />
      )}
    </div>
  );
}

// ---------- breadcrumbs ----------

function Crumbs({ world, page, go }: { world: World; page: Page; go: (p: Page) => void }) {
  const trail: { text: string; page: Page }[] = [];
  if (page.kind === "row" && world.rows[page.id]) {
    let r: Row | undefined = world.rows[page.id];
    while (r) {
      trail.unshift({ text: r.name, page: { kind: "row", id: r._id } });
      r = parentOf(world, r);
    }
  }
  if (page.kind === "table") trail.push({ text: entityType(world, page.table)?.plural ?? page.table, page });
  if (!trail.length) return <nav className="dz-crumbs" />;
  return (
    <nav className="dz-crumbs">
      <button onClick={() => go({ kind: "index" })}>
        {world.scenario.title}
      </button>
      {trail.map((c, i) => (
        <span key={i}>
          <svg width="8" height="10" viewBox="0 0 8 10" className="dz-sep">
            <path d="M2,1 L6,5 L2,9" fill="none" stroke="currentColor" strokeWidth="1.3" />
          </svg>
          <button onClick={() => go(c.page)} className={i === trail.length - 1 ? "here" : ""}>
            {c.text}
          </button>
        </span>
      ))}
    </nav>
  );
}

// ---------- the ⓘ ----------

export function Info({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("mousedown", close);
    return () => removeEventListener("mousedown", close);
  }, [open]);
  return (
    <span className="dz-info" ref={ref}>
      <button onClick={() => setOpen(!open)} aria-label="About this" className={open ? "on" : ""}>
        i
      </button>
      {open && <div className="dz-pop">{children}</div>}
    </span>
  );
}

const Legend = () => (
  <Info>
    <p>Each line is one state machine on this row. Stations are its states, laid out along the usual path. Above the line: detours that come back. Below: other endings. A ringed dot is a final state.</p>
    <p>Coloured track is where it has been, with how long ago. A small cross is an attempt that was refused. A dot on the track in another line's colour is a step that machine made happen, by a link.</p>
    <p>Drag the dot to a lit station to send that event. You confirm before anything changes. A ring round the dot is a timer filling up.</p>
  </Info>
);

// ---------- index ----------

function IndexPage({ world, go }: { world: World; go: (p: Page) => void }) {
  const system = world.scenario.entities.filter((e) => e.system);
  const roots = world.scenario.entities.filter((e) => !e.parent && !e.system);
  return (
    <div className="dz-page">
      <div className="dz-title">
        <h1>{world.scenario.title}</h1>
        <Info>
          <p>{world.scenario.blurb}</p>
          <p>Each row's marks are its state machines, one small line per machine with a dot where it is. On the right, where its children are: a bigger dot means more of them there.</p>
        </Info>
      </div>
      {system.length > 0 && (
        <div className="dz-system">
          {system.map((type) => {
            const rows = rowsOf(world, type.table);
            return (
              <button key={type.table} className="dz-sys" onClick={() => go({ kind: "table", table: type.table })}>
                <span className="dz-sys-name">
                  {type.plural}
                  <em>{rows.length}</em>
                </span>
                {machinesOn(world, type.table).map((m) => (
                  <CountLine key={m.name} world={world} machine={m.name} rows={rows} big />
                ))}
              </button>
            );
          })}
        </div>
      )}
      {roots.map((type) => {
        const rows = rowsOf(world, type.table);
        const childTypes = world.scenario.entities.filter((e) => e.parent === type.table);
        return (
          <section key={type.table} className="dz-section">
            <h2>
              {machinesOn(world, type.table).length ? <button onClick={() => go({ kind: "table", table: type.table })}>{type.plural}</button> : type.plural}
              <em>{rows.length}</em>
            </h2>
            <ul className="dz-list">
              {rows.map((r) => (
                <li key={r._id}>
                  <button onClick={() => go({ kind: "row", id: r._id })}>
                    <span className="dz-name">{r.name}</span>
                    <span className="dz-sig">
                      {machinesOn(world, r.table).map((m) => (
                        <Signature key={m.name} world={world} row={r} machine={m.name} />
                      ))}
                    </span>
                    <Kids world={world} row={r} types={childTypes} />
                    <svg width="8" height="12" viewBox="0 0 8 12" className="dz-chev">
                      <path d="M2,1.5 L6.5,6 L2,10.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** A row's children, each a small chip: its first machine's mark and its name. */
function Kids({ world, row, types }: { world: World; row: Row; types: EntityType[] }) {
  const kids = types.flatMap((t) => childrenOf(world, row._id, t.table));
  const shown = kids.slice(0, 4);
  return (
    <span className="dz-kids">
      {shown.map((k) => {
        const m = machinesOn(world, k.table)[0];
        const kind = m && k.states[m.name]?.kind;
        return (
          <span key={k._id} className="dz-kid" title={`${entityType(world, k.table)?.singular} ${k.name}${kind ? `: ${words(kind)}` : ""}`}>
            {m && <MicroLine layout={layoutLine(m, world)} colour={colourOf(world, m.name)} dots={kind ? { [kind]: 1 } : {}} />}
            <span>{k.name}</span>
          </span>
        );
      })}
      {kids.length > shown.length && <span className="dz-more">+{kids.length - shown.length}</span>}
    </span>
  );
}

/** A machine's line, tiny, with dots where rows are. */
function MicroLine({ layout, colour, dots, big }: { layout: LineLayout; colour: string; dots: Record<string, number>; big?: boolean }) {
  const cw = big ? 20 : 11;
  const lh = big ? 8 : 5;
  const pad = big ? 7 : 5;
  const w = (layout.cols - 1) * cw + pad * 2;
  const h = (layout.laneMax - layout.laneMin) * lh + pad * 2;
  const xy = (k: string) => ({ x: pad + layout.stations[k].col * cw, y: pad + (layout.stations[k].lane - layout.laneMin) * lh });
  const max = Math.max(1, ...Object.values(dots));
  return (
    <svg width={w} height={h} className="dz-micro">
      {layout.edges
        .filter((e) => !e.back)
        .map((e) => {
          const a = xy(e.from);
          const b = xy(e.to);
          return <path key={e.from + e.to} d={`M${a.x},${a.y} L${b.x},${b.y}`} stroke="#d9d3cb" strokeWidth={1.2} />;
        })}
      {Object.keys(layout.stations).map((k) => {
        const p = xy(k);
        const n = dots[k] ?? 0;
        return n ? (
          <circle key={k} cx={p.x} cy={p.y} r={(big ? 2.6 : 2.4) + (big ? 2.6 : 1.4) * Math.sqrt(n / max)} fill={colour} />
        ) : (
          <circle key={k} cx={p.x} cy={p.y} r={big ? 1.8 : 1.3} fill="#cfc9c1" />
        );
      })}
    </svg>
  );
}

function Signature({ world, row, machine }: { world: World; row: Row; machine: string }) {
  const m = world.scenario.manifests.find((x) => x.name === machine)!;
  const kind = row.states[machine]?.kind;
  const timer = row.timers[machine]?.[0];
  return (
    <span className="dz-one" title={`${machine}: ${kind ? words(kind) : "not started"}${timer ? ` · ${timer.event} in ${short(timer.dueAt - world.now)}` : ""}`}>
      <MicroLine layout={layoutLine(m, world)} colour={colourOf(world, machine)} dots={kind ? { [kind]: 1 } : {}} />
      <span style={{ color: colourOf(world, machine) }}>{kind ? words(kind) : "–"}</span>
    </span>
  );
}

function CountLine({ world, machine, rows, big }: { world: World; machine: string; rows: Row[]; big?: boolean }) {
  const m = world.scenario.manifests.find((x) => x.name === machine)!;
  const dots: Record<string, number> = {};
  for (const r of rows) {
    const k = r.states[machine]?.kind;
    if (k) dots[k] = (dots[k] ?? 0) + 1;
  }
  const title = Object.entries(dots)
    .map(([k, n]) => `${n} ${words(k)}`)
    .join(", ");
  return (
    <span title={`${machine}: ${title}`} className="dz-count">
      <MicroLine layout={layoutLine(m, world)} colour={colourOf(world, machine)} dots={dots} big={big} />
    </span>
  );
}

// ---------- entity and table pages ----------

function EntityPage({ world, page, canvas, setCanvas, go, onDragging }: { world: World; page: Page; canvas: CanvasState; setCanvas: (s: CanvasState) => void; go: (p: Page) => void; onDragging: (on: boolean) => void }) {
  const row = page.kind === "row" ? world.rows[page.id] : undefined;
  const type = row ? entityType(world, row.table) : page.kind === "table" ? entityType(world, page.table) : undefined;
  if (page.kind === "row" && !row) return <div className="dz-page">Not found.</div>;
  const title = row ? row.name : type?.plural;
  return (
    <div className="dz-page">
      <div className="dz-title">
        <h1>
          {title}
          {row && <span className="dz-type">{type?.singular.toLowerCase()}</span>}
        </h1>
        <Legend />
      </div>
      <Canvas key={page.kind === "row" ? page.id : page.kind === "table" ? page.table : "i"} state={canvas} setState={setCanvas} page={page} nav={(id) => go({ kind: "row", id })} onDragging={onDragging} />
    </div>
  );
}
