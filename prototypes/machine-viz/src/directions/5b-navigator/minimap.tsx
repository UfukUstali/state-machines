// The whole machine, folded into a corner: the ELK layout in miniature with
// the current state lit. Quiet until you hover it, when it opens up with its
// names. Click a state to have the token travel there, step by step.
import { useState } from "react";
import type { Manifest, Row } from "../../model/types";
import { arrowsFrom } from "../../model/world";
import { arrowHead, roundedPath, type MachineLayout } from "./layout";
import { C } from "./scene";

export function Minimap(props: {
  /** The machine laid out both ways; whichever fits the corner better is used. */
  layouts: MachineLayout[];
  m: Manifest;
  row?: Row;
  route?: string[];
  x: number;
  y: number;
  small: boolean;
  onPick: (kind: string) => void;
}) {
  const { m, row, route } = props;
  const [open, setOpen] = useState(false);
  const kind = row?.states[m.name]?.kind;
  const visited = new Set(row?.history.filter((h) => h.machine === m.name && !h.refused).flatMap((h) => [h.from, h.to]) ?? []);
  const next = new Set(kind ? arrowsFrom(m, kind).map((t) => t.to ?? kind) : []);
  const onRoute = new Set(route ?? []);
  // Closed it's a thumbnail; open, it's big enough to read.
  const closed = props.small ? { w: 150, h: 84 } : { w: 230, h: 130 };
  const fitOf = (l: MachineLayout, bw: number, bh: number) => Math.min(bw / l.w, bh / l.h);
  const layout = props.layouts.reduce((a, b) => (fitOf(b, closed.w, closed.h) > fitOf(a, closed.w, closed.h) * 1.1 ? b : a));
  const fit = (bw: number, bh: number) => fitOf(layout, bw, bh);
  const openS = Math.min(1, fit(760, 460));
  const box = open ? { w: layout.w * openS, h: layout.h * openS } : { w: layout.w * fit(closed.w, closed.h), h: layout.h * fit(closed.w, closed.h) };
  return (
    <div
      className={`nv-mini ${open ? "open" : ""}`}
      style={{ right: props.x, top: props.y, width: box.w + 12, height: box.h + 12 }}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <svg viewBox={`0 0 ${layout.w} ${layout.h}`} width={box.w} height={box.h}>
        {layout.edges.map((e) => {
          const hot = (e.from === kind && !e.loop) || (onRoute.has(e.from) && onRoute.has(e.to) && route!.indexOf(e.to) === route!.indexOf(e.from) + 1);
          return (
            <g key={e.id}>
              <path d={roundedPath(e.points)} fill="none" stroke={hot ? "#8f887f" : "#d9d4cd"} strokeWidth={hot ? 2.2 : 1.6} />
              <path d={arrowHead(e.points, 8)} fill={hot ? "#8f887f" : "#d9d4cd"} />
            </g>
          );
        })}
        {Object.values(layout.nodes).map((n) => {
          if (n.start) return <circle key="start" cx={n.x + n.w / 2} cy={n.y + n.h / 2} r={5} fill="#d6d1ca" />;
          const here = n.kind === kind;
          const routed = onRoute.has(n.kind);
          return (
            <g key={n.kind} className="nv-mini-node" onClick={() => props.onPick(n.kind)}>
              <rect
                x={n.x}
                y={n.y}
                width={n.w}
                height={n.h}
                rx={10}
                fill={here ? C.ink : routed ? "#f1efeb" : visited.has(n.kind) ? "#f3f1ed" : "#fff"}
                stroke={here ? C.ink : routed ? C.ink : next.has(n.kind) ? "#8f887f" : "#cfc9c1"}
                strokeWidth={here || routed ? 2.5 : 1.8}
              />
              <text className="nv-mini-label" x={n.x + n.w / 2} y={n.y + n.h / 2 + 6} textAnchor="middle" fontSize={Math.min(19, (n.w - 10) / (n.kind.length * 0.58))} fontWeight={here ? 650 : 500} fill={here ? "#fff" : C.text}>
                {n.kind}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
