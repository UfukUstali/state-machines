// Direction 1, the entity board. The app's entities are the tabs; each one
// with a machine is a board whose columns are its states (a matrix when the
// row has two machines), entities without one are cards summing up their
// children. Drag a card to move it: only what `inspect` allows lights up.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { advance, childrenOf, createWorld, entityType, machinesOn, rowsOf, send, stateOf } from "../../model/world";
import type { Option, Scenario, World } from "../../model/types";
import { Board } from "./board";
import { Panel } from "./panel";
import { Confirm, Info, MiniRing } from "./ui";
import { diffWorlds, human, lower, nextTimer, pickAxes, primaryMachine, reachableCells, type Target } from "./lib";
import "./style.css";

type Toast = { id: number; title: string; lines: { rowId: string; text: string }[]; refused?: boolean };

function hashParam(name: string) {
  return new URLSearchParams(location.hash.split("?")[1]).get(name);
}

export default function EntityBoard({ scenario }: { scenario: Scenario }) {
  const [world, setWorld] = useState(() => createWorld(scenario));
  const tabs = scenario.entities.filter((e) => !e.system);
  const systems = scenario.entities.filter((e) => e.system);
  const [tab, setTab] = useState(() => hashParam("tab") ?? tabs[0]?.table);
  const [swap, setSwap] = useState<Record<string, boolean>>({});
  const [selected, setSelected] = useState<string | null>(() => hashParam("row"));
  const [pending, setPending] = useState<{ rowId: string; cell: string; options: Option[] } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<Toast | null>(null);
  const [live, setLive] = useState(false);

  const machines = machinesOn(world, tab);
  const axes = useMemo(() => pickAxes(machines, !!swap[tab]), [tab, swap, world.scenario]); // eslint-disable-line react-hooks/exhaustive-deps
  // Which matrix cells can ever be filled: worked out once per table, from the starting world.
  const reachable = useMemo(() => (axes?.down ? reachableCells(world, tab, axes) : null), [axes, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const mainRef = useRef<HTMLDivElement>(null);
  const [avail, setAvail] = useState({ w: 1200, h: 700 });
  useLayoutEffect(() => {
    const el = mainRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAvail((a) => (a.w === el.clientWidth && a.h === el.clientHeight ? a : { w: el.clientWidth, h: el.clientHeight })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const showMoves = (before: World, after: World, title: string, moved: { rowId: string; machine: string; from: string; to: string }[], skipFirst: boolean) => {
    if (!moved.length) return;
    const ids = new Set(moved.map((m) => m.rowId));
    setFlash(ids);
    const lines = moved.slice(skipFirst ? 1 : 0).map((m) => {
      const r = after.rows[m.rowId];
      const type = entityType(after, r.table)?.singular.toLowerCase() ?? r.table;
      const many = machinesOn(after, r.table).length > 1;
      const what = many ? `${lower(m.machine)} ` : "";
      return { rowId: m.rowId, text: m.from === "start" ? `${r.name} (${type}) created, ${what}${lower(m.to)}` : `${r.name} ${what}${lower(m.from)} → ${lower(m.to)}` };
    });
    setToast({ id: Date.now(), title, lines });
    void before;
  };

  useEffect(() => {
    if (!flash.size) return;
    const t = setTimeout(() => setFlash(new Set()), 2200);
    return () => clearTimeout(t);
  }, [flash]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), toast.lines.length ? 7000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const doSend = (rowId: string, o: Option, payload: Record<string, string | number>) => {
    const res = send(world, rowId, o.machine, o.event, { by: o.by, payload });
    setWorld(res.world);
    const r = res.world.rows[rowId];
    if (!res.ok) return setToast({ id: Date.now(), title: `${human(o.event)} refused`, lines: [{ rowId, text: res.reason ?? "" }], refused: true });
    const first = res.moved[0];
    const many = machinesOn(world, r.table).length > 1;
    const title = first && first.from !== first.to ? `${r.name} ${many ? lower(first.machine) + " " : ""}→ ${lower(first.to)}` : `${r.name}: ${human(o.event).toLowerCase()}`;
    showMoves(world, res.world, title, res.moved, true);
  };

  const step = (ms: number, quiet = false) => {
    const after = advance(world, ms);
    setWorld(after);
    const moved = diffWorlds(world, after);
    if (moved.length) showMoves(world, after, quiet ? "Timers fired" : `Timers fired`, moved, false);
  };

  // A running clock, paused while you drag or confirm so the board holds still.
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    if (!live || dragging || pending) return;
    const t = setInterval(() => stepRef.current(1000, true), 1000);
    return () => clearInterval(t);
  }, [live, dragging, pending]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (pending) setPending(null);
      else setSelected(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [pending]);

  const openRow = (rowId: string) => {
    const r = world.rows[rowId];
    if (!r) return;
    setSelected(rowId);
  };

  const type = entityType(world, tab);
  const row = selected ? world.rows[selected] : null;

  return (
    <div className="eb">
      <header className="eb-top">
        <div className="eb-title">
          {scenario.title}
          <Info>
            {scenario.blurb}
            <p>Each tab is a kind of thing in the app. Drag a card to move it to another state: only the states its rules allow light up, and you confirm before anything is sent. Click a card for everything about it.</p>
          </Info>
        </div>
        <div className="eb-right">
          {systems.map((e) => (
            <SystemStatus key={e.table} world={world} table={e.table} on={tab === e.table} onClick={() => (setTab(e.table), setPending(null))} />
          ))}
          <Clock world={world} live={live} onLive={() => setLive(!live)} onStep={step} />
        </div>
      </header>
      <div className="eb-tabrow">
        <nav className="eb-tabs">
          {tabs.map((e) => (
            <button key={e.table} className={e.table === tab ? "on" : ""} onClick={() => (setTab(e.table), setPending(null))}>
              {e.plural}
              <span className="eb-count">{rowsOf(world, e.table).length}</span>
            </button>
          ))}
        </nav>
        {axes && (
          <div className="eb-toolbar">
            {axes.down ? (
              <>
                <span className="eb-axis">
                  {human(axes.across.name)} <Arrow dir="right" />
                </span>
                <span className="eb-axis">
                  {human(axes.down.name)} <Arrow dir="down" />
                </span>
                <button className="eb-icon" onClick={() => setSwap({ ...swap, [tab]: !swap[tab] })} aria-label="Swap axes" title="Swap axes">
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2 4.5h9l-2.5-2.5M12 9.5H3l2.5 2.5" />
                  </svg>
                </button>
                {axes.extra.length > 0 && <span className="eb-muted small">{axes.extra.map((m) => human(m.name)).join(", ")} on each card</span>}
              </>
            ) : axes.across.name.toLowerCase() !== type?.singular.toLowerCase() ? (
              <span className="eb-axis">{human(axes.across.name)}</span>
            ) : null}
            <Info>
              {axes.down ? (
                <>
                  A {type?.singular.toLowerCase()} runs {machines.length} machines on one row. The two with the most states make this grid; a card sits where both of its states meet. Blank cells are combinations the rules never reach. <span className="eb-final-mark inline" /> marks a final state.
                </>
              ) : (
                <>
                  One column per state of the {axes.across.name} machine, in the order the rules list them. Final states, <span className="eb-final-mark inline" />, sit narrower on the right. A ring on a card is a timer filling up.
                </>
              )}
            </Info>
          </div>
        )}
      </div>

      <div className="eb-body">
        <div className="eb-main" ref={mainRef}>
          {axes ? (
              <div className="eb-scroll">
                <Board
                  world={world}
                  table={tab}
                  axes={axes}
                  reachable={reachable}
                  selected={selected}
                  flash={flash}
                  pending={pending}
                  avail={avail}
                  onSelect={openRow}
                  onDragging={setDragging}
                  onDrop={(rowId, t: Target) => setPending({ rowId, cell: t.cell, options: t.options })}
                  overlay={
                    pending && (
                      <Confirm
                        key={pending.rowId + pending.cell}
                        options={pending.options}
                        rowName={world.rows[pending.rowId].name}
                        world={world}
                        onCancel={() => setPending(null)}
                        onSend={(payload, o) => {
                          setPending(null);
                          doSend(pending.rowId, o, payload);
                        }}
                      />
                    )
                  }
                />
              </div>
          ) : (
            <Summary world={world} table={tab} selected={selected} flash={flash} onOpen={openRow} />
          )}
        </div>
        {row && <Panel key={row._id} world={world} row={row} onClose={() => setSelected(null)} onOpen={openRow} onSend={doSend} />}
      </div>

      {toast && (
        <div className={toast.refused ? "eb-toast refused" : "eb-toast"} key={toast.id}>
          <div className="eb-toast-title">{toast.title}</div>
          {toast.lines.length > 0 && (
            <ul>
              {toast.lines.slice(0, 6).map((l, i) => (
                <li key={i}>
                  <button className="eb-link quiet" onClick={() => openRow(l.rowId)}>
                    {l.text}
                  </button>
                </li>
              ))}
              {toast.lines.length > 6 && <li className="eb-muted">and {toast.lines.length - 6} more</li>}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function Arrow({ dir }: { dir: "right" | "down" }) {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" style={{ transform: dir === "down" ? "rotate(90deg)" : undefined }}>
      <path d="M2 6h8M7 3l3 3-3 3" />
    </svg>
  );
}

/** A system-level table (a job queue) pinned at the top: its live states at a glance. */
function SystemStatus({ world, table, on, onClick }: { world: World; table: string; on: boolean; onClick: () => void }) {
  const type = entityType(world, table)!;
  const m = primaryMachine(world, table);
  const rows = rowsOf(world, table);
  if (!m) return null;
  const counts = new Map<string, number>();
  for (const r of rows) if (r.states[m.name]) counts.set(r.states[m.name].kind, (counts.get(r.states[m.name].kind) ?? 0) + 1);
  const liveStates = m.states.filter((s) => !s.final && counts.get(s.kind));
  const done = m.states.filter((s) => s.final).reduce((a, s) => a + (counts.get(s.kind) ?? 0), 0);
  return (
    <button className={on ? "eb-system on" : "eb-system"} onClick={onClick}>
      <span className={liveStates.length ? "eb-pulse" : "eb-pulse idle"} />
      <b>{type.plural}</b>
      <span className="eb-system-counts">
        {liveStates.length ? liveStates.map((s) => `${counts.get(s.kind)} ${lower(s.kind)}`).join(" · ") : "idle"}
        {done > 0 && <span className="eb-muted"> · {done} done</span>}
      </span>
    </button>
  );
}

function Clock({ world, live, onLive, onStep }: { world: World; live: boolean; onLive: () => void; onStep: (ms: number) => void }) {
  const d = new Date(world.now);
  const label = d.toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
  return (
    <div className="eb-clock">
      <button className="eb-icon" onClick={onLive} aria-label={live ? "Pause the clock" : "Run the clock"} title={live ? "Pause" : "Run"}>
        {live ? (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
            <rect x="2.5" y="2" width="2.4" height="8" rx="0.6" />
            <rect x="7.1" y="2" width="2.4" height="8" rx="0.6" />
          </svg>
        ) : (
          <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
            <path d="M3 1.8v8.4L10 6z" />
          </svg>
        )}
      </button>
      <span className="eb-time">{label}</span>
      {[
        ["+1m", 60_000],
        ["+1h", 3_600_000],
        ["+1d", 86_400_000],
      ].map(([l, ms]) => (
        <button key={l} className="eb-step" onClick={() => onStep(ms as number)}>
          {l}
        </button>
      ))}
      <Info align="right">A pretend clock. Moving it on fires any timers that fall due, like a version that never finishes building.</Info>
    </div>
  );
}

/**
 * An entity with no machine of its own: one card each, made of its
 * children's states, so "Mia" reads as "two projects, one building".
 */
function Summary({ world, table, selected, flash, onOpen }: { world: World; table: string; selected: string | null; flash: Set<string>; onOpen: (id: string) => void }) {
  const childTypes = world.scenario.entities.filter((e) => e.parent === table);
  const rows = rowsOf(world, table);
  return (
    <div className="eb-summary">
      {rows.map((r) => (
        <div key={r._id} role="button" tabIndex={0} className={`eb-sumcard${selected === r._id ? " on" : ""}`} onClick={() => onOpen(r._id)}>
          <div className="eb-sumname">{r.name}</div>
          {childTypes.map((ct) => {
            const kids = childrenOf(world, r._id, ct.table);
            const pm = primaryMachine(world, ct.table);
            if (!kids.length) return null;
            // Live ones first: they're what's happening.
            const isFinal = (k: (typeof kids)[number]) => !!(pm && k.states[pm.name] && stateOf(pm, k.states[pm.name].kind)?.final);
            const sorted = [...kids].sort((a, b) => Number(isFinal(a)) - Number(isFinal(b)) || b.createdAt - a.createdAt);
            return (
              <div className="eb-sumgroup" key={ct.table}>
                <div className="eb-sumcount">
                  {kids.length} {(kids.length === 1 ? ct.singular : ct.plural).toLowerCase()}
                </div>
                {sorted.slice(0, 4).map((k) => {
                  const t = nextTimer(world, k);
                  const s = pm && k.states[pm.name];
                  return (
                    <button
                      key={k._id}
                      className={`eb-sumkid${flash.has(k._id) ? " flash" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpen(k._id);
                      }}
                    >
                      <span className="eb-sumkid-name">{k.name}</span>
                      {t && <MiniRing progress={t.progress} overdue={t.dueAt <= world.now} />}
                      <span className={isFinal(k) ? "eb-sumkid-state final" : "eb-sumkid-state"}>{s ? lower(s.kind) : ""}</span>
                    </button>
                  );
                })}
                {sorted.length > 4 && <div className="eb-muted small">and {sorted.length - 4} more</div>}
              </div>
            );
          })}
          {childTypes.every((ct) => !childrenOf(world, r._id, ct.table).length) && <div className="eb-muted small">Nothing yet</div>}
        </div>
      ))}
    </div>
  );
}
