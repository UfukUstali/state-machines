// The still part of the map, drawn with plain React: region cards, state
// nodes, the quiet arrows and the link connectors. Rows (dots) are drawn on
// top by the Dragology layer, so this layer never has to re-render mid-drag.

import { memo, useState, type MouseEvent, type ReactNode } from "react";
import type { World } from "../../model/types";
import { manifest, senderOf } from "../../model/world";
import { linkKey, type Focus } from "./focus";
import type { Layout, LinkL, NodeL, RegionL } from "./layout";
import { nodeKey } from "./layout";

export const MARGIN = 60;
export type Zoom = "far" | "mid" | "near";
export type Hover = { x: number; y: number; body: ReactNode } | null;

type Props = {
  layout: Layout;
  world: World;
  focus: Focus | null;
  zoom: Zoom;
  onHover: (h: Hover) => void;
  onToggle: (table: string) => void;
  onZoomTo: (r: RegionL) => void;
};

export function countsIn(world: World, machine: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of Object.values(world.rows)) {
    const s = r.states[machine];
    if (s) out[s.kind] = (out[s.kind] ?? 0) + 1;
  }
  return out;
}

const Clock = ({ x, y }: { x: number; y: number }) => (
  <g transform={`translate(${x},${y})`} className="lm-clock">
    <circle r={4.2} />
    <path d="M0,-2.2 L0,0 L1.6,1" />
  </g>
);

function nodeTip(world: World, n: NodeL, count: number) {
  const m = manifest(world, n.machine);
  const s = m.states.find((x) => x.kind === n.kind)!;
  return (
    <div className="lm-tip-node">
      <div className="lm-tip-title">
        {n.kind} <span className="lm-muted">{count}</span>
      </div>
      {s.data.length > 0 && <div className="lm-mono lm-muted">{s.data.join(", ")}</div>}
      {s.timers.map((t) => (
        <div key={t.event} className="lm-tip-row">
          <span className="lm-mono">{t.event}</span> <span className="lm-muted">{t.after !== undefined ? `after ${fmtMs(t.after)}` : `at ${t.at}`}</span>
        </div>
      ))}
      {s.final && <div className="lm-muted">Final</div>}
    </div>
  );
}

const fmtMs = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)}s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)}m` : ms < 172_800_000 ? `${Math.round(ms / 3_600_000)}h` : `${Math.round(ms / 86_400_000)}d`);

const touches = (l: LinkL, key: string) => nodeKey(l.fromMachine, l.fromKind) === key || nodeKey(l.toMachine, l.toKind) === key;

function BaseMapInner({ layout, world, focus, zoom, onHover, onToggle, onZoomTo }: Props) {
  // Hovering a state shows exactly which links leave and arrive there.
  const [hotNode, setHotNode] = useState<string | null>(null);
  const tip = (e: MouseEvent, body: ReactNode) => onHover({ x: e.clientX, y: e.clientY, body });
  const off = () => onHover(null);
  const total = (table: string) => Object.values(world.rows).filter((r) => r.table === table).length;

  return (
    <svg className="lm-base" width={layout.w + MARGIN * 2} height={layout.h + MARGIN * 2}>
      <defs>
        <marker id="lm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1,1.5 L9,5 L1,8.5" className="lm-arrow-head" />
        </marker>
        <marker id="lm-arrow-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1,1.5 L9,5 L1,8.5" className="lm-arrow-head hot" />
        </marker>
        <marker id="lm-arrow-link" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M1,1.5 L9,5 L1,8.5" className="lm-arrow-head link" />
        </marker>
        <marker id="lm-born" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7">
          <circle cx="5" cy="5" r="3.2" className="lm-born-head" />
        </marker>
      </defs>
      <g transform={`translate(${MARGIN},${MARGIN})`}>
        {layout.regions.map((r) => {
          const dim = focus && !focus.tables.has(r.table);
          return (
            <g key={r.table} className={`lm-region${dim ? " dim" : ""}${r.type.system ? " system" : ""}`} style={{ transform: `translate(${r.x}px,${r.y}px)` }}>
              <rect className="lm-card" width={r.w} height={r.h} rx={14} onDoubleClick={() => onZoomTo(r)} />
              <g className="lm-region-head" onClick={() => onToggle(r.table)}>
                <rect width={r.w} height={34} fill="transparent" />
                <path className="lm-chevron" d={r.collapsed ? "M14,13 L18,17 L14,21" : "M12,15 L16,19 L20,15"} />
                <text x={28} y={21.5} className="lm-region-title">
                  {r.type.plural}
                  <tspan className="lm-region-count" dx={7}>
                    {total(r.table)}
                  </tspan>
                </text>
              </g>
              {r.collapsed &&
                r.machines.map((m, i) => {
                  const counts = countsIn(world, m.name);
                  const states = manifest(world, m.name).states;
                  const sum = Math.max(1, Object.values(counts).reduce((a, b) => a + b, 0));
                  let x = 16;
                  const w = r.w - 32;
                  return (
                    <g key={m.name} transform={`translate(0,${38 + i * 14})`}>
                      <rect x={16} width={w} height={6} rx={3} className="lm-bar-track" />
                      {states.map((s) => {
                        const c = counts[s.kind] ?? 0;
                        if (!c) return null;
                        const sw = (c / sum) * w;
                        const el = (
                          <rect key={s.kind} x={x + 0.5} width={Math.max(2, sw - 1)} height={6} rx={3} className={`lm-bar-seg${s.final ? " final" : ""}`} onMouseMove={(e) => tip(e, <span>{s.kind} <span className="lm-muted">{c}</span></span>)} onMouseLeave={off} />
                        );
                        x += sw;
                        return el;
                      })}
                    </g>
                  );
                })}
            </g>
          );
        })}

        {layout.bundles.map((bn) => {
          const fromT = manifest(world, bn.fromMachine).table, toT = manifest(world, bn.toMachine).table;
          // With an entity in focus, the exact state-to-state links take over from the bundle.
          const hot = false;
          const dim = (focus && !(focus.tables.has(fromT) && focus.tables.has(toT))) || (focus && bn.links.some((l) => focus.links.has(linkKey(l)))) || (hotNode && !bn.links.some((l) => touches(l, hotNode)));
          return (
            <g key={bn.id} className={`lm-link${hot ? " hot" : ""}${dim ? " dim" : ""}`}>
              <path d={bn.d} className="lm-link-line" markerEnd="url(#lm-arrow-link)" />
              <path
                d={bn.d}
                className="lm-edge-hit"
                onMouseMove={(e) =>
                  tip(
                    e,
                    <div>
                      <div className="lm-tip-title">
                        {bn.fromMachine} <span className="lm-muted">→</span> {bn.toMachine}
                      </div>
                      {bn.links.map((l) => (
                        <div key={l.id} className="lm-tip-row">
                          <span className="lm-muted">{l.fromKind}</span> <span className="lm-mono">{l.kind === "creates" ? "+ " : ""}{l.events.join(", ")}</span> <span className="lm-muted">→ {l.toKind}</span>
                        </div>
                      ))}
                    </div>,
                  )
                }
                onMouseLeave={off}
              />
            </g>
          );
        })}
        {layout.regions.map((r) => {
          if (r.collapsed) return null;
          const dim = focus && !focus.tables.has(r.table);
          return (
            <g key={`m-${r.table}`} className={`lm-region-body${dim ? " dim" : ""}`}>
              {r.machines.map((m) => {
                const mf = manifest(world, m.name);
                const counts = countsIn(world, m.name);
                return (
                  <g key={m.name}>
                    {m.showLabel && (
                      <text x={m.x} y={m.y + 12} className="lm-machine-label">
                        {m.field}
                      </text>
                    )}
                    {m.edges.map((e) => {
                      const hot = focus?.edges.has(`${m.name}:${e.from}>${e.to}`);
                      return (
                        <g key={e.id}>
                          <path d={e.d} className={`lm-edge${hot ? " hot" : ""}`} markerEnd={`url(#${hot ? "lm-arrow-hot" : "lm-arrow"})`} />
                          <path
                            d={e.d}
                            className="lm-edge-hit"
                            onMouseMove={(ev) =>
                              tip(
                                ev,
                                <div>
                                  {e.events.map((x) => (
                                    <div key={x} className="lm-tip-row">
                                      <span className="lm-mono">{x}</span> <span className="lm-muted">{senderOf(mf, x, e.from)}</span>
                                    </div>
                                  ))}
                                </div>,
                              )
                            }
                            onMouseLeave={off}
                          />
                        </g>
                      );
                    })}
                    {m.start && <circle cx={m.start.x} cy={m.start.y} r={4} className="lm-start" />}
                    {Object.values(m.nodes).map((n) => {
                      const c = counts[n.kind] ?? 0;
                      const k = nodeKey(n.machine, n.kind);
                      const cls = ["lm-node", c ? "busy" : "empty", n.final ? "final" : "", focus?.visited.has(k) ? "visited" : "", focus?.current.has(k) ? "current" : ""].join(" ");
                      return (
                        <g key={k} data-node={k} className={cls} transform={`translate(${n.x},${n.y})`} onMouseMove={(e) => tip(e, nodeTip(world, n, c))} onMouseEnter={() => setHotNode(k)} onMouseLeave={() => { off(); setHotNode(null); }}>
                          <rect width={n.w} height={n.h} rx={9} className="lm-node-box" />
                          {n.final && <rect x={3} y={3} width={n.w - 6} height={n.h - 6} rx={6.5} className="lm-node-inner" />}
                          <text x={10} y={16} className="lm-node-name">
                            {n.kind}
                          </text>
                          {n.timers.length > 0 && <Clock x={n.w - (zoom === "far" ? 12 : 30)} y={12} />}
                          {zoom !== "far" && c > 0 && (
                            <text x={n.w - 10} y={16} className="lm-node-count" textAnchor="end">
                              {c}
                            </text>
                          )}
                          {zoom === "far" && c > 0 && (
                            <text x={n.w / 2} y={24 + (n.h - 24) / 2 + Math.min(26, n.h - 24) * 0.36} className="lm-node-big" textAnchor="middle" fontSize={Math.min(26, n.h - 24)}>
                              {c}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                );
              })}
            </g>
          );
        })}

        {layout.links.map((l) => {
          const hot = focus?.links.has(linkKey(l));
          if (!hot && !(hotNode && touches(l, hotNode))) return null;
          return (
            <g key={l.id} className="lm-link hot detail">
              <path d={l.d} className="lm-link-line" markerEnd={l.kind === "creates" ? "url(#lm-born)" : "url(#lm-arrow-link)"} />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

export const BaseMap = memo(BaseMapInner);
