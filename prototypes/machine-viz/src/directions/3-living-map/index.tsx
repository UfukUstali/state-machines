// Direction 3, "Living map": the whole app as one picture where the diagram is
// the dashboard. Each entity type is a region holding its machines' state
// graphs, and every real row sits as a dot in the state it's in. Click a dot
// to focus that entity in place; drag it to send an event; scrub time to
// watch the population flow.

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import type { Scenario, World } from "../../model/types";
import { advance, childrenOf, createWorld, entityType, formatAgo, machinesOn, manifest, send } from "../../model/world";
import { BaseMap, MARGIN, type Hover, type Zoom } from "./BaseMap";
import { Dots, placeDots, type MapState } from "./Dots";
import { focusOf } from "./focus";
import { capacities, compose, nodeKey, rawLayout, type Raw, type RegionL } from "./layout";
import { Scrubber } from "./Scrubber";
import { diffMoved, formatSpan, nextDue, startOf, stepTimes, worldAt } from "./timeline";
import "./styles.css";

type View = { x: number; y: number; k: number };
const EMPTY = new Set<string>();
const HOUR = 3_600_000;

/** The zoom that fits a whole layout in the viewport (same padding as fitTo). */
function fitK(layout: { w: number; h: number }, size: { w: number; h: number }) {
  return Math.min((size.w - 80) / layout.w, (size.h - 160) / layout.h);
}

/**
 * Start with every region open, then fold the quietest ones (fewest rows
 * still in a live, non-final state) until the whole map fits at a zoom where
 * state names are still readable. The system region folds last. Generic: it
 * only looks at the rows and the screen, so a small app stays fully open and
 * a nine-machine one keeps its busiest entities in view.
 */
function initialCollapsed(world: World, raw: Raw, size: { w: number; h: number }): Set<string> {
  const scenario = world.scenario;
  const out = new Set<string>();
  const alive = (t: string) =>
    Object.values(world.rows).filter((r) => r.table === t && Object.entries(r.states).some(([m, s]) => !manifest(world, m).states.find((x) => x.kind === s.kind)?.final)).length;
  const candidates = scenario.entities
    .filter((e) => machinesOn(scenario, e.table).length > 0)
    .sort((a, b) => Number(!!a.system) - Number(!!b.system) || alive(a.table) - alive(b.table));
  for (const e of candidates) {
    if (fitK(compose(scenario, raw, out), size) >= 0.6) break;
    out.add(e.table);
  }
  return out;
}

export default function LivingMap({ scenario }: { scenario: Scenario }) {
  const [live, setLive] = useState<World>(() => createWorld(scenario));
  const [raw, setRaw] = useState<Raw | null>(null);
  const [collapsedState, setCollapsed] = useState<Set<string> | null>(null);
  const collapsed = collapsedState ?? EMPTY;
  const [time, setTime] = useState<number | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [pulse, setPulse] = useState<string[]>([]);
  const [pending, setPending] = useState<MapState | null>(null);
  const [hover, setHover] = useState<Hover>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 0.8 });
  const [animating, setAnimating] = useState(false);
  const [size, setSize] = useState({ w: 1200, h: 800 });
  const viewport = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const caps = capacities(live);
    rawLayout(scenario, caps.slots, caps.popSlots).then(setRaw);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenario]);

  useEffect(() => {
    if (raw && !collapsedState && size.w > 0) setCollapsed(initialCollapsed(live, raw, size));
  }, [raw, collapsedState, size, scenario]);
  const layout = useMemo(() => (raw && collapsedState ? compose(scenario, raw, collapsedState) : null), [raw, collapsedState, scenario]);
  const shown = useMemo(() => (time === null ? live : worldAt(live, time)), [live, time]);
  const focus = useMemo(() => focusOf(shown, focusId), [shown, focusId]);
  const base = useMemo<MapState | null>(() => (layout ? { world: shown, layout, focus, pulse } : null), [shown, layout, focus, pulse]);
  const mapState = pending ?? base;
  const zoom: Zoom = view.k < 0.5 ? "far" : view.k < 0.85 ? "mid" : "near";

  // ---------- view ----------

  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);

  const fitTo = useCallback(
    (box: { x: number; y: number; w: number; h: number }, animate: boolean, maxK = 1.15) => {
      const padTop = 64, padBottom = 96, padX = 40;
      const k = Math.max(0.2, Math.min(maxK, (size.w - padX * 2) / box.w, (size.h - padTop - padBottom) / box.h));
      const x = (size.w - box.w * k) / 2 - (box.x + MARGIN) * k;
      const y = padTop + (size.h - padTop - padBottom - box.h * k) / 2 - (box.y + MARGIN) * k;
      setAnimating(animate);
      setView({ x, y, k });
      if (animate) setTimeout(() => setAnimating(false), 450);
    },
    [size],
  );
  const fitAll = useCallback((animate: boolean) => layout && fitTo({ x: 0, y: 0, w: layout.w, h: layout.h }, animate), [layout, fitTo]);

  const didFit = useRef(false);
  useEffect(() => {
    if (layout && !didFit.current && size.w > 0) {
      didFit.current = true;
      fitAll(false);
    }
  }, [layout, size, fitAll]);

  useEffect(() => {
    const el = viewport.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setAnimating(false);
      const box = el.getBoundingClientRect();
      const px = e.clientX - box.left, py = e.clientY - box.top;
      setView((v) => {
        if (e.ctrlKey || e.metaKey) {
          const k = Math.max(0.2, Math.min(2.4, v.k * Math.exp(-e.deltaY * 0.01)));
          return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
        }
        return { ...v, x: v.x - e.deltaX, y: v.y - e.deltaY };
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const zoomBy = (f: number) => {
    setAnimating(true);
    setView((v) => {
      const k = Math.max(0.2, Math.min(2.4, v.k * f));
      const cx = size.w / 2, cy = size.h / 2;
      return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
    });
    setTimeout(() => setAnimating(false), 450);
  };

  const onPointerDown = (e: RPointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest(".lm-ui")) return;
    const start = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y };
    let moved = false;
    const target = e.target as Element;
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - start.x, dy = ev.clientY - start.y;
      if (!moved && dx * dx + dy * dy < 16) return;
      moved = true;
      setAnimating(false);
      setView((v) => ({ ...v, x: start.vx + dx, y: start.vy + dy }));
    };
    const up = () => {
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      // A plain click on empty canvas lets go of the focus.
      if (!moved && !target.closest(".lm-region-head, .lm-node, .lm-dot") && !pending) setFocusId(null);
    };
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
  };

  // ---------- focus ----------

  const focusRow = useCallback(
    (rowId: string) => {
      if (pending) return;
      const f = focusOf(shown, rowId);
      setFocusId(rowId);
      if (!f || !layout) return;
      // Open every region the entity's family lives in, then frame them.
      const open = new Set([...collapsed].filter((t) => !f.tables.has(t)));
      if (open.size !== collapsed.size) setCollapsed(open);
      const next = open.size !== collapsed.size ? compose(scenario, raw!, open) : layout;
      const rs = next.regions.filter((r) => f.tables.has(r.table));
      const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y));
      const x1 = Math.max(...rs.map((r) => r.x + r.w)), y1 = Math.max(...rs.map((r) => r.y + r.h));
      // Leave room on the left for the entity card.
      fitTo({ x: x0 - 330, y: y0, w: x1 - x0 + 330, h: y1 - y0 }, true, 1.1);
    },
    [shown, layout, collapsed, scenario, raw, fitTo, pending],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (pending) setPending(null);
      else setFocusId(null);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [pending]);

  // ---------- sending ----------

  const flash = (ids: string[]) => {
    setPulse(ids);
    setTimeout(() => setPulse((p) => (p === ids ? [] : p)), 1400);
  };

  const onDrop = useCallback((s: MapState) => {
    if (s.preview) setPending(s);
    else setPending(null);
  }, []);

  const confirm = (payload: Record<string, string>) => {
    const p = pending?.preview;
    if (!p) return;
    const res = send(live, p.rowId, p.machine, p.event, { by: p.by, payload, seed: p.seed });
    setPending(null);
    if (res.ok) {
      setLive(res.world);
      flash(res.moved.map((m) => `dot-${m.rowId}-${m.machine}`));
    }
  };

  const tick = (ms: number) => {
    setTime(null);
    const next = advance(live, ms);
    flash(diffMoved(live, next));
    setLive(next);
  };
  const due = nextDue(live);

  // ---------- render ----------

  const times = useMemo(() => stepTimes(live), [live]);
  const t0 = useMemo(() => startOf(live), [live]);
  const toggle = useCallback((table: string) => setCollapsed((c) => { const n = new Set(c); if (n.has(table)) n.delete(table); else n.add(table); return n; }), []);
  const zoomTo = useCallback((r: RegionL) => fitTo(r, true, 1.4), [fitTo]);

  return (
    <div className="lm" ref={viewport} onPointerDown={onPointerDown}>
      <div className={`lm-canvas${animating ? " animating" : ""}`} style={{ transform: `translate(${view.x}px,${view.y}px) scale(${view.k})` }}>
        {layout && <BaseMap layout={layout} world={pending?.world ?? shown} focus={focus} zoom={zoom} onHover={setHover} onToggle={toggle} onZoomTo={zoomTo} />}
        {mapState && (
          <div className="lm-dots">
            <Dots state={mapState} zoom={zoom} canDrag={time === null && !pending} onFocus={focusRow} onDrop={onDrop} />
          </div>
        )}
        {pulse.length > 0 && base && zoom !== "far" && (
          <svg className="lm-fx" width={1} height={1}>
            <g transform={`translate(${MARGIN},${MARGIN})`} key={pulse.join()}>
              {placeDots(base).dots.filter((d) => pulse.includes(d.id)).map((d) => (
                <circle key={d.id} cx={d.x} cy={d.y} r={5} className="lm-pulse" />
              ))}
            </g>
          </svg>
        )}

      </div>

      {hover && !pending && (
        <div className="lm-tip lm-ui" style={{ left: hover.x + 14, top: hover.y + 12 }}>
          {hover.body}
        </div>
      )}

      <Toolbar scenario={scenario} world={shown} onPick={focusRow} onFit={() => fitAll(true)} onZoom={zoomBy} allOpen={collapsed.size === 0} onAll={() => setCollapsed(collapsed.size ? new Set() : new Set(scenario.entities.filter((e) => machinesOn(scenario, e.table).length).map((e) => e.table)))} />

      {focusId && shown.rows[focusId] && <EntityCard world={shown} rowId={focusId} onPick={focusRow} onClose={() => setFocusId(null)} />}

      {pending?.preview && layout && <Confirm state={pending} view={view} onConfirm={confirm} onCancel={() => setPending(null)} />}

      <div className="lm-time lm-ui">
        <div className="lm-time-label">{time === null ? "Now" : `${formatSpan(live.now - time)} ago`}</div>
        <Scrubber width={size.w - 300} start={t0} now={live.now} times={times} t={time ?? live.now} onScrub={(t) => setTime(t >= live.now - (live.now - t0) * 0.004 ? null : t)} />
        <div className="lm-time-buttons">
          <IconButton title="Back to now" disabled={time === null} onClick={() => setTime(null)}>
            <path d="M4 10a6 6 0 1 0 2-4.5M4 3v3h3" />
          </IconButton>
          <IconButton title={due ? `Fire the next timer (${formatSpan(due - live.now)})` : "No timers running"} disabled={!due} onClick={() => due && tick(Math.max(0, due - live.now) + 1)}>
            <path d="M5 4l6 6-6 6M14 4v12" />
          </IconButton>
          <IconButton title="Move the clock on an hour" onClick={() => tick(HOUR)}>
            <circle cx="10" cy="10" r="6.5" />
            <path d="M10 6v4l2.5 1.5" />
          </IconButton>
        </div>
      </div>
    </div>
  );
}

// ---------- small pieces ----------

function IconButton({ title, onClick, disabled, children, on }: { title: string; onClick: () => void; disabled?: boolean; children: ReactNode; on?: boolean }) {
  return (
    <button className={`lm-icon${on ? " on" : ""}`} title={title} aria-label={title} disabled={disabled} onClick={onClick}>
      <svg viewBox="0 0 20 20" width="18" height="18">
        {children}
      </svg>
    </button>
  );
}

function Toolbar({ scenario, world, onPick, onFit, onZoom, allOpen, onAll }: { scenario: Scenario; world: World; onPick: (id: string) => void; onFit: () => void; onZoom: (f: number) => void; allOpen: boolean; onAll: () => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState(false);
  const results = useMemo(() => {
    const s = q.trim().toLowerCase();
    return Object.values(world.rows)
      .filter((r) => !s || r.name.toLowerCase().includes(s) || (entityType(world, r.table)?.plural.toLowerCase().includes(s) ?? false))
      .sort((a, b) => scenario.entities.findIndex((e) => e.table === a.table) - scenario.entities.findIndex((e) => e.table === b.table) || a.createdAt - b.createdAt)
      .slice(0, 14);
  }, [q, world, scenario]);
  return (
    <div className="lm-toolbar lm-ui">
      <div className="lm-search">
        <svg viewBox="0 0 20 20" width="16" height="16" className="lm-search-icon">
          <circle cx="9" cy="9" r="5.5" />
          <path d="M13 13l4 4" />
        </svg>
        <input placeholder={scenario.title} value={q} onChange={(e) => setQ(e.target.value)} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 150)} />
        {open && (
          <div className="lm-results">
            {results.map((r) => {
              const parent = r.parentId ? world.rows[r.parentId] : undefined;
              return (
                <button key={r._id} onMouseDown={() => { onPick(r._id); setQ(""); setOpen(false); }}>
                  <span>{r.name}</span>
                  <span className="lm-muted">{entityType(world, r.table)?.singular}{parent ? ` · ${parent.name}` : ""}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
      <div className="lm-tool-group">
        <IconButton title={allOpen ? "Collapse every region" : "Open every region"} onClick={onAll}>
          {allOpen ? <path d="M5 8l5-4 5 4M5 12l5 4 5-4" /> : <path d="M5 4l5 4 5-4M5 16l5-4 5 4" />}
        </IconButton>
        <IconButton title="Zoom out" onClick={() => onZoom(1 / 1.3)}>
          <path d="M5 10h10" />
        </IconButton>
        <IconButton title="Zoom in" onClick={() => onZoom(1.3)}>
          <path d="M5 10h10M10 5v10" />
        </IconButton>
        <IconButton title="Fit the whole map" onClick={onFit}>
          <path d="M4 8V4h4M12 4h4v4M16 12v4h-4M8 16H4v-4" />
        </IconButton>
        <IconButton title="How to read this" on={info} onClick={() => setInfo(!info)}>
          <circle cx="10" cy="10" r="7" />
          <path d="M10 9v5M10 6.2v.1" />
        </IconButton>
      </div>
      {info && (
        <div className="lm-info">
          <p>{scenario.blurb}</p>
          <ul>
            <li><Legend kind="dot" /> A row, in the state it's in. Click to focus it, drag to send an event.</li>
            <li><Legend kind="edge" /> A transition. Hover for its events.</li>
            <li><Legend kind="link" /> A link: one machine moving another.</li>
            <li><Legend kind="final" /> A final state.</li>
            <li><Legend kind="clock" /> A state with a timer.</li>
          </ul>
          <p className="lm-muted">Pinch or ⌘-scroll to zoom: far out shows counts, closer shows rows. Click a region's name to fold it. Drag the time bar to replay.</p>
        </div>
      )}
    </div>
  );
}

function Legend({ kind }: { kind: "dot" | "edge" | "link" | "final" | "clock" }) {
  return (
    <svg width="26" height="14" className="lm-legend">
      {kind === "dot" && <circle cx="13" cy="7" r="4.3" className="lm-dot-core" />}
      {kind === "edge" && <path d="M2 7h20" className="lm-edge" markerEnd="url(#lm-arrow)" />}
      {kind === "link" && <path d="M2 7h20" className="lm-link-line" style={{ opacity: 1 }} />}
      {kind === "final" && (
        <g>
          <rect x="3" y="1" width="20" height="12" rx="4" className="lm-node-box" />
          <rect x="5.5" y="3.5" width="15" height="7" rx="2.5" className="lm-node-inner" />
        </g>
      )}
      {kind === "clock" && (
        <g transform="translate(13,7)" className="lm-clock">
          <circle r={4.2} />
          <path d="M0,-2.2 L0,0 L1.6,1" />
        </g>
      )}
    </svg>
  );
}

function EntityCard({ world, rowId, onPick, onClose }: { world: World; rowId: string; onPick: (id: string) => void; onClose: () => void }) {
  const row = world.rows[rowId];
  const type = entityType(world, row.table);
  const ms = machinesOn(world, row.table);
  const parent = row.parentId ? world.rows[row.parentId] : undefined;
  const kids = childrenOf(world, row._id);
  const groups = new Map<string, typeof kids>();
  for (const k of kids) groups.set(k.table, [...(groups.get(k.table) ?? []), k]);
  const steps = [...row.history].reverse().slice(0, 9);
  return (
    <div className="lm-card-panel lm-ui">
      <div className="lm-card-head">
        <div>
          <div className="lm-card-name">{row.name}</div>
          <div className="lm-muted">
            {type?.singular}
            {parent && (
              <span>
                {" · "}
                <button className="lm-linkish" onClick={() => onPick(parent._id)}>{parent.name}</button>
              </span>
            )}
          </div>
        </div>
        <IconButton title="Close" onClick={onClose}>
          <path d="M6 6l8 8M14 6l-8 8" />
        </IconButton>
      </div>
      {ms.length > 0 && (
        <div className="lm-card-states">
          {ms.map((m) => {
            const s = row.states[m.name];
            const timer = row.timers[m.name]?.[0];
            return (
              <div key={m.name} className="lm-card-state">
                {ms.length > 1 && <span className="lm-muted">{m.field}</span>}
                <span className="lm-pill">{s?.kind ?? "not started"}</span>
                {timer && <span className="lm-muted lm-mono">{timer.event} {formatAgo(world, timer.dueAt)}</span>}
              </div>
            );
          })}
        </div>
      )}
      {[...groups].map(([table, list]) => (
        <div key={table} className="lm-card-kids">
          <span className="lm-muted">{entityType(world, table)?.plural}</span>
          <div className="lm-chips">
            {list.map((k) => (
              <button key={k._id} className="lm-chip" onClick={() => onPick(k._id)}>{k.name}</button>
            ))}
          </div>
        </div>
      ))}
      {steps.length > 0 && (
        <ol className="lm-steps">
          {steps.map((h, i) => (
            <li key={i} className={h.refused ? "refused" : ""} title={h.refused ?? (h.via ? `Moved by ${h.via.machine}` : `Sent by ${h.by}`)}>
              <span className="lm-muted lm-step-at">{formatAgo(world, h.at)}</span>
              <span className="lm-mono">{h.event}</span>
              <span className="lm-muted">{h.refused ? "refused" : h.from === h.to ? "stayed" : `→ ${h.to}`}</span>
              {h.via && <span className="lm-via" />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Confirm({ state, view, onConfirm, onCancel }: { state: MapState; view: View; onConfirm: (payload: Record<string, string>) => void; onCancel: () => void }) {
  const p = state.preview!;
  const n = state.layout.nodes.get(nodeKey(p.machine, p.to));
  const data = state.world.rows[p.rowId]?.states[p.machine]?.data ?? {};
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(p.fields.map((f) => [f.replace(/\?$/, ""), String(data[f.replace(/\?$/, "")] ?? "")])));
  if (!n) return null;
  // Beside the state it's going to, so the preview stays visible underneath.
  const right = (n.x + n.w + MARGIN) * view.k + view.x + 12;
  const x = right + 236 < innerWidth ? right : (n.x + MARGIN) * view.k + view.x - 248;
  const y = Math.min(innerHeight - 260, Math.max(60, (n.y + MARGIN) * view.k + view.y - 6));
  const linked = p.moved.length - 1;
  const row = state.world.rows[p.rowId];
  return (
    <form
      className="lm-confirm lm-ui"
      style={{ left: x, top: y }}
      onSubmit={(e) => {
        e.preventDefault();
        onConfirm(values);
      }}
    >
      <div className="lm-confirm-head">
        <span className="lm-mono lm-confirm-event">{p.event}</span>
        <span className="lm-muted">{row?.name}</span>
      </div>
      <div className="lm-muted lm-confirm-sub">
        by {p.by}
        {linked > 0 && ` · moves ${linked} more`}
      </div>
      {p.fields.map((f) => {
        const k = f.replace(/\?$/, "");
        return (
          <label key={k} className="lm-field">
            <span className="lm-mono lm-muted">{k}</span>
            <input value={values[k] ?? ""} onChange={(e) => setValues({ ...values, [k]: e.target.value })} />
          </label>
        );
      })}
      <div className="lm-confirm-buttons">
        <IconButton title="Cancel" onClick={onCancel}>
          <path d="M6 6l8 8M14 6l-8 8" />
        </IconButton>
        <button type="submit" className="lm-send" title="Send" aria-label="Send" autoFocus>
          <svg viewBox="0 0 20 20" width="18" height="18">
            <path d="M5 10.5l3.2 3.2L15 7" />
          </svg>
        </button>
      </div>
    </form>
  );
}
