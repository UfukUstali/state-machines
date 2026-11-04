// Direction 5D, Timeline tree: a row's life drawn as a path through time,
// like a git graph. The trail is what happened; the only future shown is one
// step ahead, as stubs at the tip. Drag the token onto a stub to take it,
// click any earlier step to fork from there. The whole machine only appears
// on hover, as a small map beside whatever you're pointing at.
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DraggableRenderer, type DragStatus } from "dragology";
import type { Manifest, Scenario } from "../../model/types";
import { entityType, manifest, stateOf } from "../../model/world";
import { arrowHead, layoutMachine, roundedPath, type Dir, type MachineLayout } from "./layout";
import { C, geometry, LABELS_X, makeScene, slots, TIME, type Api, type Geo, type Hover } from "./timeline";
import {
  causesOf, childrenOfNode, depthBetween, focusTables, formatClock, formatSpan, freshTree, guardsOf, laneMachines, leafOf, settle, splitLane, targetsFor, trailOf,
  type Line, type Target, type TT,
} from "./tree";
import "./style.css";

export default function TimelineTree({ scenario }: { scenario: Scenario }) {
  const tables = useMemo(() => focusTables(scenario), [scenario]);
  const [focus, setFocus] = useState(tables[0]);
  const books = useRef(new Map<string, TT>());
  const [tt, setTT] = useState<TT>(() => freshTree(scenario, tables[0]));
  const ttRef = useRef(tt);
  ttRef.current = tt;

  // The small maps, one per machine, both directions; the card picks the bigger fit.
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

  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1200, h: 700 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // ---------- moving through the tree ----------
  const goTo = useCallback((id: string) => setTT((t) => (t.nodes[id] && t.head !== id ? settle({ ...t, head: id, notice: undefined }) : t)), []);
  const back = () => {
    const p = ttRef.current.nodes[ttRef.current.head].parent;
    if (p) goTo(p);
  };
  const forward = () => {
    const kid = childrenOfNode(ttRef.current, ttRef.current.head)[0];
    if (kid) goTo(kid.id);
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
      e.preventDefault();
      if (e.shiftKey) forward();
      else back();
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  });

  const noticeTimer = useRef<number | undefined>(undefined);
  const [aim, setAim] = useState<{ lane: string; aim?: string } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const onDrop = useCallback((s: TT) => {
    setAim(null);
    setTT({ ...s, drag: undefined, hint: undefined, pose: undefined, last: undefined, scrub: 0 });
    if (s.notice) {
      clearTimeout(noticeTimer.current);
      const n = s.notice;
      noticeTimer.current = window.setTimeout(() => setTT((t) => (t.notice === n ? { ...t, notice: undefined } : t)), 2600);
    }
  }, []);
  // The drag's status, not its preview state: a preview can arrive after the drop and leave the aim stuck.
  const onStatus = useCallback((st: DragStatus<TT>) => {
    const s = st.type === "dragging" ? st.result.dropState : undefined;
    const time = s?.hint?.lane === TIME;
    const next = s?.hint && !time ? { lane: s.hint.lane, aim: s.hint.aim } : null;
    if (s?.hint) setHover(null);
    setAim((old) => (old?.lane === next?.lane && old?.aim === next?.aim ? old : next));
    setScrubbing(time);
  }, []);

  // ---------- hover ----------
  const [hover, setHover] = useState<(Hover & { rect: DOMRect }) | null>(null);
  const api = useRef<Api>({ hover: () => {}, goTo: () => {} });
  api.current = {
    hover: (h) => {
      if (aim) return;
      setHover(h ? { ...h, rect: h.el.getBoundingClientRect() } : null);
    },
    goTo: (id) => {
      setHover(null);
      goTo(id);
    },
  };

  // A drop or a rewind redraws what was under the pointer, so its mouseleave never comes.
  useEffect(() => setHover(null), [tt.head, tt.nodes]);

  const switchFocus = (t: string) => {
    books.current.set(focus, ttRef.current);
    setFocus(t);
    setTT(books.current.get(t) ?? freshTree(scenario, t));
    setHover(null);
  };
  const restart = () => setTT((t) => ({ ...freshTree(scenario, focus), off: t.off }));
  const toggleGuard = (key: string) => setTT((t) => ({ ...t, off: t.off.includes(key) ? t.off.filter((k) => k !== key) : [...t.off, key] }));

  const W = Math.max(900, size.w);
  const H = Math.max(500, size.h);
  const scene = useMemo(() => makeScene(W, H, api), [W, H]);
  const geo = useMemo(() => geometry(tt, W, H), [tt, W, H]);
  const head = tt.nodes[tt.head];
  const trail = trailOf(tt);

  // The lane whose stubs are drawn at full strength: the one you're pointing at or dragging, else the one that just moved.
  const live = (key?: string) => (key && geo.lanes.some((l) => l.key === key && !l.final) ? key : undefined);
  const hot = live(aim?.lane) ?? live(hover && hover.kind !== "branch" ? hover.lane : undefined) ?? live(head.step.actor) ?? geo.lanes.find((l) => !l.final)?.key;
  // While time is pulled, every timer's stub comes forward, whichever lane it's on.
  const causes = aim?.aim ? causesOf(tt, head.world, aim.lane, aim.aim) : [];
  const hotCss =
    (hot && !scrubbing ? `.tt-fan[data-lane="${hot}"] .tt-stub { opacity: 1; }` : "") +
    (scrubbing ? `.tt-fan .tt-stub[data-timer="1"] { opacity: 1; }` : "") +
    causes.map((c) => `.tt-fan[data-lane="${c.lane}"] .tt-stub[data-stub="${c.key}"] { opacity: 1; }`).join("");

  const type = entityType(scenario, focus);
  const offCount = tt.off.length;

  return (
    <div className="tt">
      <style>{hotCss}</style>
      <header className="tt-top">
        <div className="tt-tabs">
          {tables.map((t) => (
            <button key={t} className={t === focus ? "on" : ""} onClick={() => switchFocus(t)}>
              {entityType(scenario, t)?.singular ?? t}
            </button>
          ))}
        </div>
        <button className="tt-icon" title={`Start a new ${type?.singular.toLowerCase()}`} onClick={restart}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <div className="tt-spacer" />
        <button className="tt-icon" title="Back a step (⌘Z)" disabled={!head.parent} onClick={back}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 4L2.5 7.5 6 11M3 7.5h6.5a3.5 3.5 0 010 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="tt-icon" title="Forward (⇧⌘Z)" disabled={!childrenOfNode(tt, tt.head).length} onClick={forward}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M10 4l3.5 3.5L10 11M13 7.5H6.5a3.5 3.5 0 000 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <Pop
          align="right"
          button={(open, toggle) => (
            <button className={`tt-icon ${open ? "on" : ""}`} title="Guards" onClick={toggle}>
              <svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 1.8l5 1.9v3.9c0 3.2-2.1 5.6-5 6.6-2.9-1-5-3.4-5-6.6V3.7z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
              {offCount > 0 && <span className="tt-badge">{offCount}</span>}
            </button>
          )}
        >
          <Guards tt={tt} onToggle={toggleGuard} />
        </Pop>
        <Pop
          align="right"
          button={(open, toggle) => (
            <button className={`tt-info ${open ? "on" : ""}`} onClick={toggle} aria-label="About">
              i
            </button>
          )}
        >
          <p><b>One {type?.singular.toLowerCase()}'s life, left to right.</b> Each column is a step; each lane is a machine. Its children get lanes when they're born.</p>
          <p>The faint stubs at the tip are the only moves from here. Drag a token onto one to take it. A stub that stops at a wall is refused: aim at it to read why.</p>
          <p>Click any earlier step to go back there. Your next move forks, and the old future stays as a faint branch you can click to return to.</p>
          <p>Pull the violet knob along the top to let time pass; timers fire as you reach them. Hover anything to see where it sits in the whole machine.</p>
        </Pop>
      </header>
      <div className="tt-canvas" ref={wrapRef} onScroll={() => setHover(null)} onMouseLeave={() => setHover(null)}>
        <DraggableRenderer draggable={scene} state={tt} onDropState={onDrop} onDragStatus={onStatus} width={W} height={Math.max(geo.H, H)} />
        <Card tt={tt} geo={geo} hover={hover} aim={aim} layouts={layouts} wrap={wrapRef.current} trail={trail.map((n) => n.id)} />
      </div>
    </div>
  );
}

// ---------- the hover card: what this is, and where it sits in the whole machine ----------

type CardModel = { machine: string; title: ReactNode; sub?: ReactNode; tone?: string; lit?: string; current?: string; edge?: [string, string]; visited: string[]; data?: Record<string, string | number> };

function Card({ tt, geo, hover, aim, layouts, wrap, trail }: { tt: TT; geo: Geo; hover: (Hover & { rect: DOMRect }) | null; aim: { lane: string; aim?: string } | null; layouts: Record<string, Record<Dir, MachineLayout>>; wrap: HTMLDivElement | null; trail: string[] }) {
  if (!wrap) return null;
  const head = tt.nodes[tt.head];
  const box = wrap.getBoundingClientRect();
  let model: CardModel | undefined;
  let anchor: { x: number; y: number; w: number; h: number } | undefined;

  const laneOf = (key: string) => geo.lanes.find((l) => l.key === key);
  const visitedOn = (key: string, upto = geo.head) => {
    const L = laneOf(key);
    return L ? [...new Set(L.kinds.slice(0, upto + 1).filter((k): k is string => !!k))] : [];
  };
  const stubModel = (lane: string, t: Target, kind: string): CardModel => ({
    machine: splitLane(lane)[1],
    title: (
      <>
        <span className="tt-card-ev">{t.events.join(" · ")}</span>
        <span className="tt-card-arrow">{t.loop ? "↺" : "→"}</span>
        {t.loop ? "" : t.to}
      </>
    ),
    sub: t.ok ? (t.tone === "timer" ? <span className="tone-timer">◷ fires in {formatSpan(t.dueIn ?? 0)}</span> : <span>by {t.by}</span>) : <span className={`tone-${t.tone}`}>{t.reason}</span>,
    current: kind,
    lit: t.to,
    edge: t.loop ? undefined : [kind, t.to],
    visited: visitedOn(lane),
  });

  if (aim?.aim) {
    const L = laneOf(aim.lane);
    const targets = L ? targetsFor(tt, head.world, L.key) : [];
    const j = targets.findIndex((t) => t.key === aim.aim);
    if (L && j >= 0) {
      const t = targets[j];
      // Aiming at a refusal: the bubble at the token already says why, so the card is just the map.
      model = { ...stubModel(L.key, t, L.kinds[geo.head] ?? ""), sub: t.ok ? stubModel(L.key, t, "").sub : undefined };
      anchor = { x: geo.headX + LABELS_X, y: L.y + slots(targets.length)[j] - 12, w: Math.max(...targets.map(labelWidth)), h: 24 };
    }
  } else if (hover) {
    const r = hover.rect;
    anchor = { x: r.left - box.left + wrap.scrollLeft, y: r.top - box.top + wrap.scrollTop, w: r.width, h: r.height };
    const L = laneOf(hover.lane);
    if (L) {
      if (hover.kind === "stub") {
        const all = targetsFor(tt, head.world, L.key);
        const t = all.find((x) => x.key === hover.key);
        if (t) model = stubModel(L.key, t, L.kinds[geo.head] ?? "");
        // Beside the fan's labels, clear of the longest, not over its neighbours.
        anchor = { ...anchor, x: geo.headX + LABELS_X, w: Math.max(...all.map(labelWidth)) };
      } else if (hover.kind === "node") {
        const i = trail.indexOf(hover.nodeId);
        const mv: Line | undefined = L.moves[i];
        const kind = L.kinds[i] ?? "";
        const at = tt.nodes[hover.nodeId].world.now - tt.t0;
        model = {
          machine: L.machine,
          title: kind,
          sub: mv ? (
            <span>
              <span className="tt-card-ev">{mv.event}</span> by {mv.via ? mv.via.machine : mv.by} · +{formatClock(at)}
            </span>
          ) : undefined,
          lit: kind,
          edge: mv && mv.from !== "start" && mv.from !== mv.to ? [mv.from, mv.to] : undefined,
          visited: visitedOn(L.key, i),
        };
      } else if (hover.kind === "token") {
        const kind = L.kinds[geo.head] ?? "";
        const row = head.world.rows[L.rowId];
        model = { machine: L.machine, title: row.name, current: kind, lit: kind, visited: visitedOn(L.key), data: row.states[L.machine]?.data, sub: <span className="tt-card-field">{manifest(head.world, L.machine).field}</span> };
      } else if (hover.kind === "branch") {
        const leaf = tt.nodes[hover.leafId];
        const kind = leaf.world.rows[L.rowId]?.states[L.machine]?.kind ?? "";
        const n = depthBetween(tt, hover.nodeId, hover.leafId);
        const leafTrail = trailOf(tt, leaf.id);
        model = {
          machine: L.machine,
          title: <>A future you left</>,
          sub: (
            <span>
              {n} step{n === 1 ? "" : "s"} on, ending in <b>{kind}</b>. Click to go back to it.
            </span>
          ),
          lit: kind,
          visited: [...new Set(leafTrail.map((x) => x.world.rows[L.rowId]?.states[L.machine]?.kind).filter((k): k is string => !!k))],
        };
      }
    }
  }
  if (!model || !anchor) return null;
  const layout = layouts[model.machine];
  const CW = 340, CH = 300;
  // Stubs get their card beside the fan, clear of the other stubs. Things on the trail get it below
  // (or above, near the bottom), so it doesn't cover the steps either side.
  const beside = aim?.aim || hover?.kind === "stub";
  let left: number, top: number;
  if (beside) {
    const fitsRight = anchor.x + anchor.w + 14 + CW < geo.W - 8;
    left = fitsRight ? anchor.x + anchor.w + 14 : Math.max(8, anchor.x - CW - 14);
    top = Math.max(wrap.scrollTop + 8, anchor.y - 10);
  } else {
    left = Math.min(geo.W - CW - 8, Math.max(8, anchor.x - 24));
    const below = anchor.y + anchor.h + 14;
    top = below + CH < wrap.scrollTop + wrap.clientHeight ? below : Math.max(wrap.scrollTop + 8, anchor.y - CH - 6);
  }
  return (
    <div className="tt-card" style={{ left, top, maxWidth: CW }}>
      <div className="tt-card-title">{model.title}</div>
      {model.sub && <div className="tt-card-sub">{model.sub}</div>}
      {model.data && (
        <pre className="tt-code">
          {"{ "}kind: <b>"{model.current}"</b>
          {Object.entries(model.data).map(([k, v]) => `, ${k}: ${typeof v === "number" && v > 1e12 ? "…" : JSON.stringify(v)}`).join("")}
          {" }"}
        </pre>
      )}
      {layout && <MiniMap layouts={layout} m={manifest(head.world, model.machine)} model={model} />}
    </div>
  );
}

/** Roughly how wide a stub's label runs: its state, then its events (or timer). */
const labelWidth = (t: Target) => (t.loop ? 14 : t.to.length * 7.2) + (t.tone === "timer" ? 50 : t.events.join(" · ").length * 6.2) + 22;

function MiniMap({ layouts, m, model }: { layouts: Record<Dir, MachineLayout>; m: Manifest; model: CardModel }) {
  const BW = 316, BH = 220;
  const fit = (l: MachineLayout) => Math.min(1.1, BW / l.w, BH / l.h);
  const l = fit(layouts.RIGHT) >= fit(layouts.DOWN) * 0.92 ? layouts.RIGHT : layouts.DOWN;
  const s = fit(l);
  const [ea, eb] = model.edge ?? ["", ""];
  const hiEdge = l.edges.find((e) => e.from === ea && e.to === eb);
  return (
    <svg className="tt-map" width={Math.ceil(l.w * s)} height={Math.ceil(l.h * s)}>
      <g transform={`scale(${s})`}>
        {/* Every way in and out of the lit state shows a shade darker than the rest of the machine. */}
        {l.edges.map((e) => {
          if (e === hiEdge) return null;
          const near = e.from === model.lit || e.to === model.lit;
          return <path key={e.id} d={roundedPath(e.points, 5)} fill="none" stroke={near ? "#b5afa7" : "#e4e0da"} strokeWidth={(near ? 1.2 : 1) / s} />;
        })}
        {l.edges
          .filter((e) => e !== hiEdge && e.from === model.lit && e.to !== "start")
          .map((e) => (
            <path key={e.id + "a"} d={arrowHead(e.points, 4 / Math.sqrt(s))} fill="#b5afa7" />
          ))}
        {hiEdge && (
          <g>
            <path d={roundedPath(hiEdge.points, 5)} fill="none" stroke={C.ink} strokeWidth={1.7 / s} />
            <path d={arrowHead(hiEdge.points, 5 / Math.sqrt(s))} fill={C.ink} />
          </g>
        )}
        {Object.values(l.nodes).map((n) => {
          if (n.start) return <circle key={n.kind} cx={n.x + n.w / 2} cy={n.y + n.h / 2} r={3} fill={C.faint} />;
          const lit = n.kind === model.lit;
          const cur = n.kind === model.current && !lit;
          const seen = model.visited.includes(n.kind);
          const final = !!stateOf(m, n.kind)?.final;
          return (
            <g key={n.kind} transform={`translate(${n.x},${n.y})`}>
              <rect width={n.w} height={n.h} rx={6} fill={lit ? C.ink : seen ? "#efece7" : "#fbfaf8"} stroke={lit ? C.ink : cur ? C.ink : "#d9d4cd"} strokeWidth={(cur ? 1.6 : 1) / s} strokeDasharray={final && !lit ? `${3 / s} ${2 / s}` : undefined} />
              <text x={n.w / 2} y={n.h / 2 + 3.6} textAnchor="middle" fontSize={10.5} fontWeight={lit || cur ? 600 : 450} fill={lit ? "#fff" : seen || cur ? C.text : C.muted}>
                {n.kind}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
}

// ---------- guards ----------

function Guards({ tt, onToggle }: { tt: TT; onToggle: (key: string) => void }) {
  const ms = laneMachines(tt.scenario, tt.focus).filter((m) => guardsOf(m).length);
  return (
    <div className="tt-guards">
      <div className="tt-guards-head">Guards</div>
      {!ms.length && <p className="tt-empty">No guards on these machines.</p>}
      {ms.map((m) => (
        <div key={m.name} className="tt-guard-group">
          {ms.length > 1 && <div className="tt-machine">{m.name}</div>}
          {guardsOf(m).map((g) => {
            const key = `${m.name}.${g}`;
            const off = tt.off.includes(key);
            return (
              <label key={key} className="tt-guard" title={m.guards[g]}>
                <button className={`tt-switch ${off ? "off" : ""}`} onClick={() => onToggle(key)} aria-label={`${g} ${off ? "fails" : "passes"}`}>
                  <span />
                </button>
                <span className={`tt-gname ${off ? "off" : ""}`}>{g}</span>
              </label>
            );
          })}
        </div>
      ))}
    </div>
  );
}

function Pop({ children, button, align }: { children: ReactNode; button: (open: boolean, toggle: () => void) => ReactNode; align?: "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("mousedown", close);
    return () => removeEventListener("mousedown", close);
  }, [open]);
  return (
    <span className="tt-popwrap" ref={ref}>
      {button(open, () => setOpen(!open))}
      {open && <div className={`tt-pop ${align ?? ""}`}>{children}</div>}
    </span>
  );
}

