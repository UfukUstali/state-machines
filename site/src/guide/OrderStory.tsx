// Page 2's sketch of the example: a tea order's journey chalked straight onto the board, a small drawing for
// each state with its name under it, the main line read left to right and the other endings branching off
// below, and each wait marked on its arrow. The names, the shape of the journey and the waits all come from
// the order machine's manifest; only the drawings are picked by state name. On a phone it stacks top to bottom.
import { human } from "@viewer/words";
import type { Manifest } from "@viewer/types";
import { useMemo, type CSSProperties, type ReactNode } from "react";
import { useDrawn } from "../Chalk";
import { machine } from "../data";

type Step = { from: string; to: string; wait?: number; events: string[] };
type Journey = { main: string[]; steps: Step[]; branches: Step[] };

/** "2 min", "45 s", "1 h". */
const waitWords = (ms: number) => (ms >= 3_600_000 ? `${Math.round(ms / 3_600_000)} h` : ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.round(ms / 1000)} s`);

/**
 * The journey from the state an order starts in: the longest run of moves is the main line (where two are as
 * long, the one a person makes rather than a timer), and every other move out of it is a branch.
 */
function journeyOf(m: Manifest): Journey {
  const timerOf = (from: string, event: string) => m.states.find((s) => s.kind === from)?.timers.find((t) => t.event === event);
  const moves = m.transitions.filter((t) => t.from !== "start" && t.to && t.to !== t.from);
  const targets = (from: string) => [...new Set(moves.filter((t) => t.from === from).map((t) => t.to!))];
  const byPerson = (from: string, to: string) => moves.some((t) => t.from === from && t.to === to && !timerOf(from, t.event));
  const longest = (from: string, seen: Set<string>): string[] => {
    let best: string[] = [];
    for (const to of targets(from)) {
      if (seen.has(to)) continue;
      const run = longest(to, new Set([...seen, to]));
      const better = run.length > best.length || (run.length === best.length && byPerson(from, to) && !byPerson(from, best[0]));
      if (better) best = run;
    }
    return [from, ...best];
  };
  const first = m.transitions.find((t) => t.from === "start")?.to ?? m.states[0].kind;
  const main = longest(first, new Set([first]));
  const stepOf = (from: string, to: string): Step => {
    const events = moves.filter((t) => t.from === from && t.to === to).map((t) => t.event);
    const timed = events.map((event) => timerOf(from, event)).find(Boolean);
    return { from, to, wait: timed?.after, events: events.filter((event) => !timerOf(from, event)) };
  };
  const steps = main.slice(1).map((to, i) => stepOf(main[i], to));
  const branches = main.flatMap((from) => targets(from).filter((to) => !main.includes(to)).map((to) => stepOf(from, to)));
  return { main, steps, branches };
}

/** The journey in one sentence or three, for a screen reader. */
function sentence({ main, steps, branches }: Journey) {
  const line = main.map((kind, i) => (steps[i]?.wait ? `${kind} for ${waitWords(steps[i].wait!)}` : kind)).join(", then ");
  const off = branches.map((b) => {
    const how = [...(b.wait ? [`after ${waitWords(b.wait)}`] : []), ...b.events.map((event) => `by ${human(event).toLowerCase()}`)];
    return `From ${b.from} it can end ${b.to} instead${how.length ? `, ${how.join(" or ")}` : ""}.`;
  });
  return [`A tea order's journey: ${line}.`, ...off].join(" ");
}

// The drawings, each about 80 by 70 around its middle. Strokes only: they go through the chalk filter.
const cup = "M -16 -6 H 16 L 13 15 C 12 20 9 22 5 22 H -5 C -9 22 -12 20 -13 15 Z";
const cupHandle = "M 15 -1 C 25 -2 25 12 13 12";
const saucer = "M -25 26 C -10 29 10 29 25 26";
const steam = (x: number, y: number) => `M ${x} ${y} c -5 -4 4 -7 0 -11 c -4 -4 4 -6 1 -10`;
/** A drawing's strokes: chalk white, or `accent` (steam, a coin's way back, frost) in its own colour; `at` moves a part. */
type Part = { d: string[]; accent?: boolean; at?: [number, number] };
const DRAWINGS: Record<string, Part[]> = {
  // An order ticket at the front of a queue of them.
  waiting: [
    { d: ["M -12 -28 H 18 V 22 L 13 27 L 8 22 L 3 27 L -2 22 L -7 27 L -12 22 Z", "M -5 -18 H 11", "M -5 -9 H 11", "M -5 0 H 6"] },
    { d: ["M -12 -22 H -20 V 18", "M -20 -16 H -28 V 12"] },
  ],
  // A teapot with steam from its spout.
  steeping: [
    {
      d: [
        "M -20 -4 C -22 14 -12 24 0 24 C 12 24 22 14 20 -4 C 18 -14 -18 -14 -20 -4 Z",
        "M -11 -11 C -7 -18 7 -18 11 -11",
        "M -2 -17 C -3 -22 3 -22 2 -17",
        "M -19 2 C -27 1 -31 -6 -35 -13",
        "M -17 13 C -27 11 -32 0 -35 -13",
        "M 19 -3 C 31 -5 32 15 17 14",
      ],
    },
    { d: [steam(-36, -18), steam(-26, -21)], accent: true },
  ],
  // A cup on the counter, steaming.
  ready: [{ d: [cup, cupHandle, saucer, "M -38 32 H 38"] }, { d: [steam(-5, -11), steam(6, -11)], accent: true }],
  // A cup carried off.
  collected: [
    { d: [cup, cupHandle], at: [8, 0] },
    { d: ["M -40 -2 H -26", "M -42 7 H -24", "M -38 16 H -26"] },
    { d: [steam(9, -11)], accent: true },
  ],
  // A coin going back.
  refunded: [
    {
      d: [
        "M 4 -14 C 13 -14 18 -7 18 2 C 18 11 12 18 4 18 C -5 18 -11 11 -11 2 C -11 -7 -5 -14 4 -14 Z",
        "M 9 -5 C 6 -8 -1 -8 -1 -3 C -1 2 9 1 9 6 C 9 11 1 11 -2 8",
        "M 4 -11 V 14",
      ],
    },
    { d: ["M 22 -18 C 14 -32 -16 -32 -26 -12", "M -26 -12 L -29 -22", "M -26 -12 L -17 -15"], accent: true },
  ],
  // A cup gone cold: no steam, a little frost.
  cold: [{ d: [cup, cupHandle, saucer] }, { d: ["M 26 -30 V -14", "M 19 -26 L 33 -18", "M 19 -18 L 33 -26"], accent: true }],
};

/** An arrow from (x1, y1) to (x2, y2), bowed through (cx, cy), with its head. */
function arrow(x1: number, y1: number, cx: number, cy: number, x2: number, y2: number) {
  const [dx, dy] = [x2 - cx, y2 - cy];
  const len = Math.hypot(dx, dy) || 1;
  const [ux, uy] = [dx / len, dy / len];
  const head = (turn: number) => {
    const [c, s] = [Math.cos(turn), Math.sin(turn)];
    return `${(x2 - 10 * (ux * c - uy * s)).toFixed(1)} ${(y2 - 10 * (ux * s + uy * c)).toFixed(1)}`;
  };
  return { line: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`, head: `M ${head(0.5)} L ${x2} ${y2} L ${head(-0.5)}` };
}

type Place = { kind: string; x: number; y: number; order: number };
type Link = { line: string; head: string; wait?: { text: string; x: number; y: number; anchor: "start" | "middle" | "end" }; order: number };

function Sketch({ width, height, places, links, className }: { width: number; height: number; places: Place[]; links: Link[]; className: string }) {
  const stroke = (d: string, key: string, order: number) => <path key={key} d={d} pathLength={1} style={{ "--i": order } as CSSProperties} />;
  return (
    <svg className={className} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
      {places.map(({ kind, x, y, order }) => {
        const drawing = DRAWINGS[kind];
        return (
          <g key={kind} className="story-place" data-kind={kind}>
            <g transform={`translate(${x} ${y})`} filter="url(#chalk)">
              {(drawing ?? [{ d: ["M -18 -18 H 18 V 18 H -18 Z"] }]).map((part, i) => (
                <g key={i} className={part.accent ? `accent ${kind}` : undefined} transform={part.at ? `translate(${part.at[0]} ${part.at[1]})` : undefined}>
                  {part.d.map((d, j) => stroke(d, `${i}-${j}`, order))}
                </g>
              ))}
            </g>
            <text className="story-name" x={x} y={y + 58}>
              {kind}
            </text>
          </g>
        );
      })}
      {links.map(({ line, head, wait, order }, i) => (
        <g key={i} className="story-link">
          <g filter="url(#chalk)">
            {stroke(line, "line", order)}
            {stroke(head, "head", order)}
          </g>
          {wait && (
            <text className="story-wait" x={wait.x} y={wait.y} textAnchor={wait.anchor}>
              {wait.text}
            </text>
          )}
        </g>
      ))}
    </svg>
  );
}

/** Left to right, with each branch below and to the right of the state it leaves. */
function wide({ main, steps, branches }: Journey) {
  const col = (i: number) => 80 + i * 180;
  const [top, below] = [52, 206];
  const places: Place[] = [
    ...main.map((kind, i) => ({ kind, x: col(i), y: top, order: i * 2 })),
    ...branches.map((b) => ({ kind: b.to, x: col(main.indexOf(b.from) + 1), y: below, order: main.indexOf(b.from) * 2 + 2 })),
  ];
  const links: Link[] = [
    ...steps.map((s, i) => {
      const [x1, x2] = [col(i) + 48, col(i + 1) - 48];
      return { ...arrow(x1, top, (x1 + x2) / 2, top - 6, x2, top), wait: s.wait ? { text: waitWords(s.wait), x: (x1 + x2) / 2, y: top - 16, anchor: "middle" as const } : undefined, order: i * 2 + 1 };
    }),
    ...branches.map((b) => {
      const i = main.indexOf(b.from);
      const [x1, y1, x2, y2] = [col(i) + 6, top + 74, col(i + 1) - 50, below];
      return { ...arrow(x1, y1, x1 + 6, y2 + 2, x2, y2), wait: b.wait ? { text: waitWords(b.wait), x: x1 + 26, y: below - 30, anchor: "start" as const } : undefined, order: i * 2 + 1 };
    }),
  ];
  return { width: col(main.length - 1) + 80, height: below + 76, places, links };
}

/** Top to bottom, with each branch to the right, halfway down to the next state. */
function narrow({ main, steps, branches }: Journey) {
  const row = (i: number) => 50 + i * 156;
  const [left, right] = [92, 256];
  const places: Place[] = [
    ...main.map((kind, i) => ({ kind, x: left, y: row(i), order: i * 2 })),
    ...branches.map((b) => ({ kind: b.to, x: right, y: row(main.indexOf(b.from)) + 78, order: main.indexOf(b.from) * 2 + 2 })),
  ];
  const links: Link[] = [
    ...steps.map((s, i) => {
      const [y1, y2] = [row(i) + 72, row(i + 1) - 38];
      return { ...arrow(left, y1, left - 5, (y1 + y2) / 2, left, y2), wait: s.wait ? { text: waitWords(s.wait), x: left - 16, y: (y1 + y2) / 2 + 7, anchor: "end" as const } : undefined, order: i * 2 + 1 };
    }),
    ...branches.map((b) => {
      const i = main.indexOf(b.from);
      const [x1, y1, x2, y2] = [left + 44, row(i) + 4, right - 46, row(i) + 74];
      return { ...arrow(x1, y1, x2 - 14, y1 + 2, x2, y2), wait: b.wait ? { text: waitWords(b.wait), x: (x1 + x2) / 2 - 4, y: y1 - 10, anchor: "middle" as const } : undefined, order: i * 2 + 1 };
    }),
  ];
  return { width: right + 64, height: row(main.length - 1) + 78, places, links };
}

export function OrderStory({ name = "order" }: { name?: string }): ReactNode {
  const journey = useMemo(() => journeyOf(machine(name)), [name]);
  const [ref, drawn] = useDrawn<HTMLElement>();
  const across = wide(journey);
  const down = narrow(journey);
  return (
    <figure ref={ref} className={`order-story ${drawn ? "in" : ""}`} role="img" aria-label={sentence(journey)}>
      <Sketch className="story-wide" {...across} />
      <Sketch className="story-narrow" {...down} />
    </figure>
  );
}
