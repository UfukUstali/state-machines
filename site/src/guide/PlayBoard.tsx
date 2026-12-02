// Page 5's figure: a tea order's moves out of waiting, drawn in chalk, that
// you can poke. Each arrow's label sends its event to a pretend order, using the
// real rules from the tea example's manifest: its events, its guard and
// reason, its timer and how long it waits, and the refusal messages `send`
// gives. The sugar limit is the example's own constant (scripts/manifests.ts).
import { human } from "@viewer/words";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { machine, teaLimits } from "../data";

const FROM = "waiting";
// A made-up member of staff, for START's payload. The field's name comes from the manifest.
const STAFF = "Sam";
// What the example's place effect counts from: a new order has no sugar.
const FIRST_COUNT = 0;
const NS = "http://www.w3.org/2000/svg";
const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** 120 seconds as "2:00". */
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

type Box = { x: number; y: number; w: number; h: number };
type Edge = { event: string; to: string; d: string; label: { x: number; y: number; w: number }; tone: string; description: string; payload?: string };

function useBoard() {
  return useMemo(() => {
    const order = machine("order");
    const state = order.states.find((s) => s.kind === FROM)!;
    const start = order.transitions.find((t) => t.from === "start")!;
    const loop = order.transitions.find((t) => t.from === FROM && (!t.to || t.to === FROM))!;
    const outs = order.transitions.filter((t) => t.from === FROM && t.to && t.to !== FROM);
    const timer = state.timers[0];
    const isTimer = (event: string) => event === timer?.event;
    // The count the loop's guard limits: the state's one number field that isn't a deadline.
    const counted = state.fields?.find((f) => f.type === "number" && !state.timers.some((each) => each.at === f.name))?.name ?? "";
    const guardReason = loop.guards.map((g) => (order.guards as Record<string, string>)[g]).filter(Boolean);
    const final = new Set(order.states.filter((s) => s.final).map((s) => s.kind));
    const payloads = Object.fromEntries(order.events.map((e) => [e.type, e.fields ?? []]));
    // The library's own wording for an event a state doesn't take.
    const fromOf = (event: string) => order.states.filter((s) => order.transitions.some((t) => t.from === s.kind && t.event === event)).map((s) => s.kind);
    const notAccepted = (kind: string, event: string) => {
      if (final.has(kind)) return `${kind} is final. Nothing more can happen.`;
      const from = fromOf(event);
      return from.length ? `${event} isn't possible while ${kind}. It's possible from ${from.join(", ")}.` : `${event} isn't possible in ${order.name}.`;
    };

    // The state it starts in on the left; where it can go stacked on the right, those a timer reaches last.
    // A role's arrow leaves from the right and enters a target's left side; a timer's leaves from below
    // and comes up into its target's bottom, so two arrows into one state read as two.
    const waiting: Box = { x: 150, y: 120, w: 150, h: 56 };
    const mid = waiting.y + waiting.h / 2;
    const targets = [...new Set(outs.map((t) => t.to!))].sort((a, b) => Number(outs.some((t) => t.to === a && isTimer(t.event))) - Number(outs.some((t) => t.to === b && isTimer(t.event))));
    const sides = (to: string) => outs.filter((t) => t.to === to && !isTimer(t.event));
    const heights = targets.map((to) => 40 + Math.max(0, sides(to).length - 1) * 26);
    const gap = 40;
    let y = mid - (heights.reduce((a, b) => a + b, 0) + gap * (targets.length - 1)) / 2;
    const boxes: Record<string, Box> = { [FROM]: waiting };
    targets.forEach((to, i) => {
      boxes[to] = { x: 520, y, w: 132, h: heights[i] };
      y += heights[i] + gap;
    });
    const below = Math.max(...Object.values(boxes).map((b) => b.y + b.h)) + 54;
    const edges: Edge[] = outs.map((t) => {
      const box = boxes[t.to!];
      const fields = payloads[t.event] ?? [];
      const payload = fields.length ? `${fields[0].replace(/\?$/, "")}: "${STAFF}"` : undefined;
      const description = t.description ?? "";
      if (isTimer(t.event)) {
        const [x0, y0, x1, y1] = [waiting.x + waiting.w / 2, waiting.y + waiting.h, box.x + box.w / 2, box.y + box.h + 4];
        const label = { x: (x0 + x1) / 2, y: (y0 + 2 * below + y1) / 4 + 4, w: human(t.event).length * 7.2 + 64 };
        return { event: t.event, to: t.to!, d: `M${x0} ${y0} C ${x0} ${below}, ${x1} ${below}, ${x1} ${y1}`, label, tone: "timer", description };
      }
      const siblings = sides(t.to!);
      const ty = box.y + (box.h * (siblings.indexOf(t) + 1)) / (siblings.length + 1);
      const x0 = waiting.x + waiting.w;
      const label = { x: 446, y: 0.216 * mid + 0.784 * ty, w: human(t.event).length * 7.2 + 22 };
      return { event: t.event, to: t.to!, d: `M${x0} ${mid} C ${x0 + 100} ${mid} ${x0 + 120} ${ty} 516 ${ty}`, label, tone: "", description, payload };
    });
    const top = Math.min(40, ...Object.values(boxes).map((b) => b.y));
    const bottom = Math.max(...Object.values(boxes).map((b) => b.y + b.h), ...edges.map((e) => e.label.y + 14));
    return {
      order,
      start,
      loop,
      edges,
      boxes,
      timer,
      seconds: Math.round((timer?.after ?? 0) / 1000),
      counted,
      maxCount: teaLimits.maxSugars,
      guardReason,
      notAccepted,
      mid,
      viewBox: `0 ${top - 10} 690 ${bottom - top + 30}`,
    };
  }, []);
}

function ringPath({ x, y, w, h }: Box) {
  const cx = x + w / 2, cy = y + h / 2, rx = w / 2 + 12, ry = h / 2 + 10;
  let d = "";
  for (let a = -0.5; a <= Math.PI * 2 + 0.35; a += 0.25) {
    const k = 1 + Math.sin(a * 3.1) * 0.03 + (a > Math.PI * 2 ? 0.08 : 0);
    d += `${d ? " L" : "M"}${(cx + Math.cos(a) * rx * k).toFixed(1)} ${(cy + Math.sin(a) * ry * k).toFixed(1)}`;
  }
  return d;
}

type Refusal = { code: string; x: number; y: number; n: number };

export function PlayBoard() {
  const b = useBoard();
  const armedText = <>row is <b>{FROM}</b> · {b.timer ? <>{b.timer.event} due in {clock(b.seconds)}</> : "nothing pending"}</>;
  const svgRef = useRef<SVGSVGElement>(null);
  const figRef = useRef<HTMLDivElement>(null);
  const dotRef = useRef<SVGCircleElement>(null);
  const puffRef = useRef<SVGGElement>(null);
  const eraserRef = useRef<HTMLDivElement>(null);
  const [kind, setKind] = useState(FROM);
  const [count, setCount] = useState(FIRST_COUNT);
  const [left, setLeft] = useState(b.seconds);
  const [armed, setArmed] = useState(false);
  const [deadline, setDeadline] = useState<number | null>(null);
  const [skipped, setSkipped] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rings, setRings] = useState(0);
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const [readout, setReadout] = useState<{ result: ReactNode; why?: string }>({ result: armedText });
  const fresh = kind === FROM && count === FIRST_COUNT && left === b.seconds;
  const kindRef = useRef(kind);
  kindRef.current = kind;

  // The timer starts once the board is on screen, and keeps its one deadline through added sugar.
  useEffect(() => {
    const el = figRef.current;
    if (!el || typeof IntersectionObserver !== "function") return setArmed(true);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && (setArmed(true), io.disconnect()), { threshold: 0.5 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // A real deadline, not a count of ticks, so a sleeping tab or a throttled timer still fires on time.
  useEffect(() => {
    if (armed && b.timer && deadline === null) setDeadline(Date.now() + b.seconds * 1000);
  }, [armed, deadline, b.timer, b.seconds]);
  useEffect(() => {
    if (deadline === null || kind !== FROM) return;
    const tick = () => setLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [deadline, kind]);
  useEffect(() => {
    if (left === 0 && kind === FROM && !busy && b.timer)
      move(b.edges.find((e) => e.event === b.timer!.event)!, `${skipped ? "skipped ahead: " : ""}the timer sent ${b.timer.event} at its deadline`);
  }, [left, kind, busy]);

  // The chalk "skip ahead": the deadline is now, so the timer fires as it would have.
  function skipAhead() {
    if (busy || kindRef.current !== FROM || !b.timer) return;
    setSkipped(true);
    setArmed(true);
    setDeadline(Date.now());
  }

  function puff(x: number, y: number, color?: string) {
    const g = puffRef.current;
    if (!g || reduced()) return;
    for (let i = 0; i < 14; i++) {
      const c = document.createElementNS(NS, "circle");
      const a = Math.random() * Math.PI * 2, d = 14 + Math.random() * 26;
      c.setAttribute("cx", String(x));
      c.setAttribute("cy", String(y));
      c.setAttribute("r", String(1 + Math.random() * 2.2));
      if (color) c.style.fill = color;
      g.append(c);
      c.animate([{ transform: "translate(0,0)", opacity: 0.9 }, { transform: `translate(${Math.cos(a) * d}px,${Math.sin(a) * d + 10}px)`, opacity: 0 }], { duration: 650 + Math.random() * 300, easing: "cubic-bezier(.2,.7,.4,1)" }).onfinish = () => c.remove();
    }
  }

  function travel(id: string, done: (at: DOMPoint) => void) {
    const path = svgRef.current?.querySelector<SVGPathElement>(`[data-path="${id}"]`);
    const dot = dotRef.current;
    if (!path || !dot) return;
    const length = path.getTotalLength(), t0 = performance.now(), dur = reduced() ? 0 : 650;
    const step = (t: number) => {
      const k = dur ? Math.min(1, (t - t0) / dur) : 1;
      const e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      const at = path.getPointAtLength(length * e);
      dot.setAttribute("cx", String(at.x));
      dot.setAttribute("cy", String(at.y));
      dot.setAttribute("visibility", k < 1 ? "visible" : "hidden");
      if (k < 1) requestAnimationFrame(step);
      else done(at);
    };
    requestAnimationFrame(step);
  }

  function refuse(at: { x: number; y: number }, code: "NOT_ACCEPTED" | "GUARD_BLOCKED", reasons: string[]) {
    setRefusal((r) => ({ code, x: at.x, y: at.y - 20, n: (r?.n ?? 0) + 1 }));
    setReadout({ result: <>{"{ status: "}<span className="no">"rejected"</span>{", code: "}<span className="no">"{code}"</span>{`, reasons: [${reasons.map((r) => JSON.stringify(r)).join(", ")}] }`}</>, why: undefined });
  }

  function move(edge: Edge, cause?: string) {
    setBusy(true);
    travel(edge.event, () => {
      const box = b.boxes[edge.to];
      setKind(edge.to);
      setRings((n) => n + 1);
      puff(box.x + 4, box.y + box.h / 2);
      setReadout({ result: <>{cause ? `${cause} · ` : ""}{"{ status: "}<span className="ok">"done"</span>{`, from: "${FROM}", to: "${edge.to}" }`}</>, why: edge.description });
      setBusy(false);
    });
  }

  function send(event: string, at: { x: number; y: number }) {
    if (busy) return;
    const current = kindRef.current;
    if (event === b.start.event || current !== FROM) return refuse(at, "NOT_ACCEPTED", [b.notAccepted(current, event)]);
    if (event === b.loop.event) {
      if (count >= b.maxCount) return refuse(at, "GUARD_BLOCKED", b.guardReason);
      setBusy(true);
      travel(event, (p) => {
        setCount((n) => n + 1);
        puff(p.x, p.y, "var(--c-yellow)");
        setReadout({ result: <>{"{ status: "}<span className="ok">"done"</span>{`, from: "${FROM}", to: "${FROM}" }`} · <b>{b.counted}: {count + 1}</b>, same deadline</>, why: b.loop.description });
        setBusy(false);
      });
      return;
    }
    const edge = b.edges.find((e) => e.event === event)!;
    move(edge, edge.payload && `sent with { ${edge.payload} }`);
  }

  // A timer's event isn't a caller's to send: out of its state, there's no deadline left to skip to.
  function timerTapped(edge: Edge) {
    if (kindRef.current === FROM) return skipAhead();
    if (busy) return;
    setReadout({ result: <>row is <b>{kindRef.current}</b> · no {edge.event} pending: its deadline left with {FROM}</> });
  }

  function rubOut() {
    if (busy) return;
    setBusy(true);
    const finish = () => {
      setKind(FROM);
      setCount(FIRST_COUNT);
      setLeft(b.seconds);
      setSkipped(false);
      setDeadline(armed && b.timer ? Date.now() + b.seconds * 1000 : null);
      setRings((n) => n + 1);
      setRefusal(null);
      setReadout({ result: armedText });
      setBusy(false);
    };
    const fig = figRef.current, eraser = eraserRef.current, svg = svgRef.current;
    if (reduced() || !fig || !eraser || !svg) return finish();
    const W = fig.clientWidth + 240;
    eraser.animate([{ transform: "translateX(0) rotate(-8deg) translateY(0)" }, { transform: `translateX(${W * 0.35}px) rotate(-4deg) translateY(40px)` }, { transform: `translateX(${W * 0.7}px) rotate(-9deg) translateY(-10px)` }, { transform: `translateX(${W}px) rotate(-5deg) translateY(30px)` }], { duration: 900, easing: "ease-in-out" });
    fig.querySelector(".board-smear")?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { duration: 1000 });
    svg.animate([{ opacity: 1 }, { opacity: 0.25, offset: 0.45 }, { opacity: 1 }], { duration: 1000 });
    setTimeout(finish, 450);
  }

  const button = (key: string, label: string, act: () => void, x: number, y: number, w: number, tone: string, children: ReactNode) => (
    <g
      key={key}
      className={`board-label ${tone}`}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-disabled={busy}
      onClick={act}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), act())}
    >
      <rect x={x - w / 2} y={y - 12} width={w} height={24} rx={12} />
      {children}
    </g>
  );
  const sendButton = (event: string, x: number, y: number, w: number, tone: string, children: ReactNode) =>
    button(event, `Send ${event}`, () => send(event, { x, y }), x, y, w, tone, children);

  const current = b.boxes[kind];
  const waiting = b.boxes[FROM];
  const counting = kind === FROM && b.timer;
  return (
    <div ref={figRef} className="board">
      <div className="board-smear" />
      <div ref={eraserRef} className="board-eraser" />
      <svg ref={svgRef} className={`board-chart ${busy ? "busy" : ""}`} viewBox={b.viewBox} role="group" aria-label={`The ${b.order.name} machine's moves out of ${FROM}. Each arrow label is a button that sends that event, and the timer's skips ahead to its deadline.`}>
        <defs>
          <marker id="board-ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path className="board-ah" d="M1 1 L9 5 L1 9" />
          </marker>
        </defs>
        <g filter="url(#chalk)">
          <circle className="board-start" cx={40} cy={b.mid} r={5} />
          <path data-path={b.start.event} className="board-edge" d={`M46 ${b.mid} L146 ${b.mid}`} markerEnd="url(#board-ah)" />
          <path data-path={b.loop.event} className="board-edge" d="M196 118 C 184 74, 266 74, 254 118" markerEnd="url(#board-ah)" />
          {b.edges.map((e) => (
            <path key={e.event} data-path={e.event} className={`board-edge ${e.tone}`} d={e.d} markerEnd="url(#board-ah)" />
          ))}
          {Object.entries(b.boxes).map(([k, box]) => (
            <rect key={k} className={`board-node ${k === kind ? "lit" : ""}`} x={box.x} y={box.y} width={box.w} height={box.h} rx={k === FROM ? 10 : 9} />
          ))}
          <path key={rings} className="board-ring" d={ringPath(current)} pathLength={1} />
          <g ref={puffRef} className="board-puff" />
        </g>
        {sendButton(b.start.event, 95, b.mid - 10, 54, "", <text x={95} y={b.mid - 5.5}>{human(b.start.event)}</text>)}
        {sendButton(b.loop.event, 225, 62, human(b.loop.event).length * 7.2 + 22, "", <text x={225} y={66.5}>{human(b.loop.event)}</text>)}
        {b.edges.map((e) =>
          e.tone === "timer"
            ? button(
                e.event,
                counting ? `Skip ahead: ${e.event} fires in ${clock(left)}` : `Skip ahead to ${e.event}`,
                () => timerTapped(e),
                e.label.x,
                e.label.y,
                e.label.w,
                e.tone,
                <>
                  <text x={e.label.x - 20} y={e.label.y + 4.5}>{human(e.event)}</text>
                  <text className="board-clock" x={e.label.x + e.label.w / 2 - 22} y={e.label.y + 4.5}>{clock(left)}</text>
                </>,
              )
            : sendButton(e.event, e.label.x, e.label.y, e.label.w, e.tone, <text x={e.label.x} y={e.label.y + 4.5}>{human(e.event)}</text>),
        )}
        <text className={`board-name ${kind === FROM ? "lit" : ""}`} x={waiting.x + waiting.w / 2} y={b.mid - 2}>{human(FROM)}</text>
        <text className="board-sub" x={waiting.x + waiting.w / 2} y={b.mid + 16}>{b.counted}: {count}</text>
        {Object.entries(b.boxes).filter(([k]) => k !== FROM).map(([k, box]) => (
          <text key={k} className={`board-name ${kind === k ? "lit" : ""}`} x={box.x + box.w / 2} y={box.y + box.h / 2 + 5}>{human(k)}</text>
        ))}
        <circle ref={dotRef} className="board-dot" r={5} cx={-20} cy={-20} visibility="hidden" />
        {refusal && (
          <text key={refusal.n} className="board-refused" x={refusal.x} y={refusal.y} onAnimationEnd={() => setRefusal(null)}>
            {refusal.code}
          </text>
        )}
      </svg>
      <div className="board-foot">
        <div className="board-readout" aria-live="polite">
          <code>{readout.result}</code>
          {readout.why && <span>{readout.why}</span>}
        </div>
        <div className="board-actions">
          {b.timer && (
            <button type="button" className="board-rub board-skip" onClick={skipAhead} disabled={busy || kind !== FROM}>
              skip ahead {clock(left)}
            </button>
          )}
          <button type="button" className="board-rub" onClick={rubOut} disabled={busy || fresh}>
            <span className="mini-eraser" aria-hidden="true" />
            rub it out
          </button>
        </div>
      </div>
    </div>
  );
}
