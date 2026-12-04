// Inline figures for the step-by-step guide: the real viewer drawing the real
// rules of the tea example's order machine. The Examples pages use the `machine`
// kind for any example's machine.
import { Diagram } from "@viewer/Diagram";
import { Mini } from "@viewer/Mini";
import { WithSettings, type Settings } from "@viewer/settings";
import type { Manifest } from "@viewer/types";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type RefObject } from "react";
import { ChalkFrame, MarginPointer } from "../Chalk";
import { machine } from "../data";
import { Link } from "../router";
import { LiveOrders } from "./LiveOrders";
import { PlayBoard } from "./PlayBoard";

const order = machine("order");
const all = [order];
// The states and their data, joined by plain arrows: the events and timers come on page 3.
const statesOnly: Manifest = {
  ...order,
  transitions: order.transitions.map((t) => ({ ...t, guards: [], effect: undefined, description: undefined })),
  states: order.states.map((state) => ({ ...state, timers: [] })),
};

function useNarrow() {
  const [narrow, setNarrow] = useState(() => (typeof matchMedia === "function" ? matchMedia("(max-width: 720px)").matches : false));
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia("(max-width: 720px)");
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return narrow;
}

/** How far a drawing grows at rest, and in a figure sized by hand: its words at about 14px, and at most about 24px. */
const REST_GROW = 1.15;
const SIZED_GROW = 1.9;
/**
 * How much bigger page 1's overview starts: wider by this share of the prose column, into the open board to its
 * right, with its drawing grown to fill it. Where the board has less room it takes what there is.
 */
const OVERVIEW_BIGGER = 0.3;
const BIGGER: Partial<Record<FigureKind, number>> = { overview: OVERVIEW_BIGGER };
/** Less open board than this beside the prose column, and a figure keeps the column's width at rest. */
const LEAST_WIDER = 24;
/** The open board the chalked hint takes beside a figure; with less, it hangs off the figure's top right corner. */
const HINT_ROOM = 214;
/** The tallest a figure is sized by hand, as a share of the window's height. */
const TALLEST = 0.85;
/** One arrow key's step, and with Shift. */
const STEP = 24;
const BIG_STEP = 96;

/** A figure sized by hand: its extra width beyond the prose column, its height, and the height the drawing gets. */
type Sized = { w: number; h: number; room: number };

/**
 * `column`, for a figure that starts wider than the prose column: the column's width, which its word size is worked
 * out for, so the whole drawing grows with the figure, and `grow`, how much more than `REST_GROW` it may grow at rest.
 */
function Drawn({ manifest, all, open = [], onOpenChange, sized, column, grow = 1 }: { manifest: Manifest; all: Manifest[]; open?: string[]; onOpenChange?: (count: number) => void; sized: Sized | null; column?: number; grow?: number }) {
  const [pins, setPins] = useState(open);
  return <Diagram manifest={manifest} all={all} pinned={pins} onPin={setPins} maxGrow={sized ? Math.max(SIZED_GROW, REST_GROW * grow) : REST_GROW * grow} room={sized?.room} wordsFor={column} onOpenChange={onOpenChange} />;
}

export type FigureKind = "overview" | "orders" | "states" | "rules" | "calling" | "descriptions" | "viewer" | "machine";

/** For the `machine` kind: the machine it draws, the machines it may name, and whether it carries the hint. */
type Drawing = { manifest: Manifest; all: Manifest[]; hint?: boolean };

type Scene = {
  title: string;
  hint?: string;
  body: ReactNode;
  settings?: Partial<Settings>;
  /** Keeps its state when the screen crosses the narrow breakpoint, instead of redrawing for it. */
  steady?: boolean;
  /** Holds a drawing that a grip in its corner makes bigger. */
  resizable?: boolean;
};

function sceneFor(kind: FigureKind, narrow: boolean, onOpenChange: (count: number) => void, sized: Sized | null, bigger: { column?: number; grow: number }, drawing?: Drawing): Scene {
  switch (kind) {
    case "machine": {
      if (!drawing) throw new Error("A machine figure needs its machine");
      return {
        title: `${drawing.manifest.name} statechart`,
        hint: drawing.hint ? "Hover or click any state" : undefined,
        resizable: true,
        body: <Drawn key={drawing.manifest.name} sized={sized} manifest={drawing.manifest} all={drawing.all} onOpenChange={onOpenChange} />,
        settings: { direction: narrow ? "vertical" : "horizontal" },
      };
    }
    case "overview":
      return {
        title: "Tea order statechart",
        hint: "Hover or click any state",
        resizable: true,
        body: <Drawn key="overview" sized={sized} {...bigger} manifest={order} all={all} onOpenChange={onOpenChange} />,
        settings: { direction: "horizontal" },
      };
    case "orders":
      return {
        title: "Made-up tea orders moving through the order's states on their own",
        hint: "Made-up orders, moving on their own",
        resizable: true,
        steady: true,
        body: <LiveOrders manifest={order} all={all} maxGrow={sized ? SIZED_GROW : REST_GROW} room={sized?.room} onOpenChange={onOpenChange} />,
        settings: { direction: "vertical" },
      };
    case "states":
      return {
        title: "Tea order states",
        resizable: true,
        body: <Drawn key="states" sized={sized} manifest={statesOnly} all={[statesOnly]} onOpenChange={onOpenChange} />,
        settings: { detail: "detailed", direction: narrow ? "vertical" : "horizontal" },
      };
    case "rules":
      return {
        title: "Tea order rules",
        hint: "Hover or click a state or arrow",
        resizable: true,
        body: <Drawn key="rules" sized={sized} manifest={order} all={all} open={["waiting"]} onOpenChange={onOpenChange} />,
        settings: { direction: "horizontal" },
      };
    case "calling":
      return {
        title: "A tea order's moves while it waits",
        hint: "Tap an arrow to send it",
        steady: true,
        body: (
          <>
            <PlayBoard />
            <div className="doc-figure-bar">
              <Link className="doc-figure-link" href="/playground">
                Try it on a live deployment →
              </Link>
            </div>
          </>
        ),
      };
    case "descriptions":
      return {
        title: "Tea order with descriptions open",
        hint: "Click any state to pin or unpin",
        resizable: true,
        body: <Drawn key="descriptions" sized={sized} manifest={order} all={all} open={["waiting", "cold"]} onOpenChange={onOpenChange} />,
        settings: { direction: "horizontal" },
      };
    case "viewer":
      return {
        title: "Admin viewer overview",
        body: (
          <div className="doc-figure-cards">
            {all.map((each) => (
              <div key={each.name} className="mv-panel mv-tile">
                <strong>{each.table[0].toUpperCase() + each.table.slice(1)}</strong>
                <Mini manifest={each} names />
              </div>
            ))}
            <div className="doc-figure-bar">
              <Link className="doc-figure-link" href="/playground">
                Open the live playground →
              </Link>
            </div>
          </div>
        ),
      };
  }
}

/**
 * The prose column's width, and the open chalkboard to its right (less 28px), for an element in the column. Never
 * the element's own width, so widening it can never feed back into the measurement.
 */
export function useBoardRoom(ref: RefObject<HTMLElement | null>) {
  const [room, setRoom] = useState({ column: 0, right: 0 });
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      const prose = el?.parentElement;
      const board = el?.closest(".board-surface");
      if (!prose || !board) return setRoom((now) => ({ ...now, right: 0 }));
      const css = getComputedStyle(prose);
      setRoom({
        column: prose.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight),
        right: Math.max(0, Math.floor(board.getBoundingClientRect().right - prose.getBoundingClientRect().right - 28)),
      });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [ref]);
  return room;
}

export function Figure({ kind, ...drawing }: { kind: FigureKind } & Partial<Drawing>) {
  const narrow = useNarrow();
  const figRef = useRef<HTMLElement>(null);
  const [openCount, setOpenCount] = useState(0);
  // Open chalkboard to the right of the prose column: all of it for a figure sized by hand, some for one that
  // widens on its own as a state opens.
  const { right, column } = useBoardRoom(figRef);
  const extra = Math.min(240, right);
  // A figure that starts wider than the column (page 1's overview): by how much, and how much more its drawing grows.
  const bigger = Math.min(right, Math.round(column * (BIGGER[kind] ?? 0)));
  const restExtra = bigger >= LEAST_WIDER ? bigger : 0;
  const grow = restExtra && column ? (column + restExtra) / column : 1;
  const [sized, setSized] = useState<Sized | null>(null);
  const [resizing, setResizing] = useState(false);
  const { title, hint, body, settings, steady, resizable } = sceneFor(kind, narrow, setOpenCount, sized, { column: restExtra ? column : undefined, grow }, drawing.manifest && drawing.all ? (drawing as Drawing) : undefined);

  const wider = Math.max(restExtra, Math.min(sized?.w ?? 0, right));
  const expanded = openCount > 0 && extra > wider;
  const widen = Math.max(wider, expanded ? extra : 0);
  const style = { ...(widen ? { "--fig-extra": `${widen}px` } : {}), ...(sized ? { minHeight: `${sized.h}px` } : {}) } as CSSProperties;
  return (
    <figure
      ref={figRef}
      className={`doc-figure mv-panel chalk-boxed ${widen ? "expanded-x" : ""} ${sized ? "sized" : ""} ${resizing ? "resizing" : ""}`}
      data-figure={kind}
      style={style}
      aria-label={title}
    >
      <ChalkFrame />
      {/* Beside the figure while the board has room for it there, else hung off its top right corner; hidden while the figure grows over it. */}
      {hint && (
        <MarginPointer hidden={widen > restExtra} corner={restExtra > 0 && right - restExtra < HINT_ROOM}>
          {hint}
        </MarginPointer>
      )}
      <WithSettings key={steady ? kind : `${kind}-${narrow ? "narrow" : "wide"}`} defaults={{ theme: "dark", direction: "horizontal", ...settings }} persist={false}>
        <div className="doc-figure-body">{body}</div>
      </WithSettings>
      {resizable && <ResizeGrip figure={figRef} sized={sized} least={restExtra} right={right} onSize={setSized} onResizing={setResizing} />}
    </figure>
  );
}

/**
 * The chalk grip in a figure's bottom right corner: dragged (mouse, pen or touch) or moved with the arrow keys,
 * it makes the figure wider, into the open board to the right of the prose column, and taller, and its drawing
 * grows with it. Never smaller than the figure at rest (`least`: how much wider than the column that is); a
 * double-click puts it back. Kept only while the page is open.
 */
function ResizeGrip({ figure, sized, least, right, onSize, onResizing }: { figure: { current: HTMLElement | null }; sized: Sized | null; least: number; right: number; onSize: (sized: Sized | null) => void; onResizing: (on: boolean) => void }) {
  // The figure at rest: its height, and how much of it isn't the drawing (padding, the dotted board's margins).
  const rest = useRef<{ h: number; chrome: number } | null>(null);
  // Where the pointer holds the grip, from the figure's bottom right corner. Sizes follow the pointer from the
  // figure's own top left, so the page scrolling as the figure grows or shrinks doesn't throw the size off.
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const unlisten = useRef<() => void>(undefined);
  useEffect(() => () => unlisten.current?.(), []);

  /** Measured as a resize starts from rest, so a figure sized by hand never counts as its rest size. */
  const learnRest = () => {
    const fig = figure.current;
    if (!fig || (sized && rest.current)) return;
    const drawing = fig.querySelector<HTMLElement>(".mv-drawing");
    rest.current = { h: fig.offsetHeight, chrome: fig.offsetHeight - (drawing?.offsetHeight ?? 0) };
  };
  const sizeTo = (w: number, h: number) => {
    const at = rest.current;
    if (!at) return;
    const tallest = Math.max(at.h, Math.round(innerHeight * TALLEST));
    const next = { w: Math.round(Math.max(least, Math.min(right, w))), h: Math.round(Math.max(at.h, Math.min(tallest, h))) };
    if (next.w <= least && next.h === at.h) return onSize(null);
    onSize({ ...next, room: next.h - at.chrome });
  };
  /** The size that puts the grip under the pointer. */
  const follow = (event: { clientX: number; clientY: number }) => {
    const fig = figure.current;
    const now = drag.current;
    const prose = fig?.parentElement;
    if (!fig || !now || !prose) return;
    const box = fig.getBoundingClientRect();
    const css = getComputedStyle(prose);
    const column = prose.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    sizeTo(event.clientX + now.dx - box.left - column, event.clientY + now.dy - box.top);
  };
  const current = () => ({ w: Math.max(least, Math.min(sized?.w ?? 0, right)), h: figure.current?.offsetHeight ?? 0 });

  const end = () => {
    const now = drag.current;
    if (!now) return;
    drag.current = null;
    unlisten.current?.();
    unlisten.current = undefined;
    onResizing(false);
  };
  const down = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    end();
    learnRest();
    const box = figure.current?.getBoundingClientRect();
    drag.current = { id: event.pointerId, dx: (box?.right ?? 0) - event.clientX, dy: (box?.bottom ?? 0) - event.clientY };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Not capturable: the window's listeners below still end the drag.
    }
    onResizing(true);
    const id = event.pointerId;
    const up = (e: globalThis.PointerEvent) => e.pointerId === id && end();
    addEventListener("pointerup", up, true);
    addEventListener("pointercancel", up, true);
    addEventListener("blur", end);
    unlisten.current = () => {
      removeEventListener("pointerup", up, true);
      removeEventListener("pointercancel", up, true);
      removeEventListener("blur", end);
    };
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    const now = drag.current;
    if (!now || now.id !== event.pointerId) return;
    // No button held: it came up where the page didn't hear it.
    if (event.buttons === 0) return end();
    follow(event);
  };
  const key = (event: KeyboardEvent<HTMLButtonElement>) => {
    const step = event.shiftKey ? BIG_STEP : STEP;
    const [dx, dy] = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowDown: [0, step], ArrowUp: [0, -step] }[event.key] ?? [0, 0];
    if (event.key === "Home" || event.key === "Escape") {
      if (!sized) return;
      event.preventDefault();
      return onSize(null);
    }
    if (!dx && !dy) return;
    event.preventDefault();
    learnRest();
    const now = current();
    sizeTo(now.w + dx, now.h + dy);
  };

  return (
    <button
      type="button"
      className="fig-grip"
      aria-label="Resize diagram"
      title="Drag to make it bigger, double-click to put it back"
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={(event) => {
        const now = drag.current;
        if (event.pointerId !== now?.id) return;
        // Where it's let go is where it ends, even if the last move before it was merged away.
        follow(event);
        end();
      }}
      onPointerCancel={(event) => event.pointerId === drag.current?.id && end()}
      onLostPointerCapture={(event) => event.pointerId === drag.current?.id && end()}
      onDoubleClick={() => onSize(null)}
      onKeyDown={key}
    >
      <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" focusable="false">
        <g filter="url(#chalk)">
          <path d="M18.2 6.4 L6.6 18.1" />
          <path d="M18.4 11.3 L11.5 18.3" />
          <path d="M18.1 15.6 L15.4 18.2" />
        </g>
      </svg>
    </button>
  );
}
