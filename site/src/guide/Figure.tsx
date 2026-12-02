// Inline figures for the step-by-step guide: the real viewer drawing the real
// rules of the coffee example's order machine, plus its generated Mermaid output.
import { stateDiagram } from "@lib/mermaid";
import { Diagram } from "@viewer/Diagram";
import { Mini } from "@viewer/Mini";
import { WithSettings, type Settings } from "@viewer/settings";
import type { Manifest } from "@viewer/types";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChalkFrame, MarginPointer } from "../Chalk";
import { machine } from "../data";
import { Link } from "../router";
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

function Drawn({ manifest, all, open = [], onOpenChange }: { manifest: Manifest; all: Manifest[]; open?: string[]; onOpenChange?: (count: number) => void }) {
  const [pins, setPins] = useState(open);
  return <Diagram manifest={manifest} all={all} pinned={pins} onPin={setPins} maxGrow={1.15} onOpenChange={onOpenChange} />;
}

export type FigureKind = "overview" | "states" | "rules" | "calling" | "mermaid" | "descriptions" | "viewer";

type Scene = {
  title: string;
  hint?: string;
  body: ReactNode;
  settings?: Partial<Settings>;
  /** Keeps its state when the screen crosses the narrow breakpoint, instead of redrawing for it. */
  steady?: boolean;
};

function sceneFor(kind: FigureKind, narrow: boolean, onOpenChange: (count: number) => void): Scene {
  switch (kind) {
    case "overview":
      return {
        title: "Coffee order statechart",
        hint: "Hover or click any state",
        body: <Drawn key="overview" manifest={order} all={all} onOpenChange={onOpenChange} />,
        settings: { direction: "horizontal" },
      };
    case "states":
      return {
        title: "Coffee order states",
        body: <Drawn key="states" manifest={statesOnly} all={[statesOnly]} onOpenChange={onOpenChange} />,
        settings: { detail: "detailed", direction: narrow ? "vertical" : "horizontal" },
      };
    case "rules":
      return {
        title: "Coffee order rules",
        hint: "Hover or click a state or arrow",
        body: <Drawn key="rules" manifest={order} all={all} open={["waiting"]} onOpenChange={onOpenChange} />,
        settings: { direction: "horizontal" },
      };
    case "calling":
      return {
        title: "A coffee order's moves while it waits",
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
    case "mermaid":
      return {
        title: "stateDiagram(order)",
        body: <pre className="doc-figure-code">{stateDiagram(order as never, all as never)}</pre>,
      };
    case "descriptions":
      return {
        title: "Coffee order with descriptions open",
        hint: "Click any state to pin or unpin",
        body: <Drawn key="descriptions" manifest={order} all={all} open={["waiting", "abandoned"]} onOpenChange={onOpenChange} />,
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

export function Figure({ kind }: { kind: FigureKind }) {
  const narrow = useNarrow();
  const figRef = useRef<HTMLElement>(null);
  const [openCount, setOpenCount] = useState(0);
  const [extra, setExtra] = useState(0);
  const { title, hint, body, settings, steady } = sceneFor(kind, narrow, setOpenCount);

  // Measure open chalkboard room to the right of the prose column (never the figure's own
  // width, so widening the figure can never feed back into the measurement).
  useLayoutEffect(() => {
    const measure = () => {
      const fig = figRef.current;
      const prose = fig?.parentElement;
      const board = fig?.closest(".board-surface");
      if (!prose || !board) return setExtra(0);
      const room = Math.floor(board.getBoundingClientRect().right - prose.getBoundingClientRect().right - 28);
      setExtra(Math.max(0, Math.min(240, room)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);

  const expanded = openCount > 0 && extra > 0;
  return (
    <figure
      ref={figRef}
      className={`doc-figure mv-panel chalk-boxed ${expanded ? "expanded-x" : ""}`}
      style={expanded ? ({ "--fig-extra": `${extra}px` } as CSSProperties) : undefined}
      aria-label={title}
    >
      <ChalkFrame />
      {hint && <MarginPointer hidden={expanded}>{hint}</MarginPointer>}
      <WithSettings key={steady ? kind : `${kind}-${narrow ? "narrow" : "wide"}`} defaults={{ theme: "dark", direction: "horizontal", ...settings }} persist={false}>
        <div className="doc-figure-body">{body}</div>
      </WithSettings>
    </figure>
  );
}
