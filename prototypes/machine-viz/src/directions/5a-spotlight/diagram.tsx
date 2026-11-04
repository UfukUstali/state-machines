// The diagram under the tokens, drawn at the spotlight's strengths. Plain SVG
// with CSS transitions on opacity and stroke, so when the token moves the
// light glides after it, and hover reveals fade in without Dragology.
import { scale, translate } from "dragology";
import type { Scenario } from "../../model/types";
import { isLinkEvent, manifest, senderOf, stateOf } from "../../model/world";
import { arrowHead, labelWidth, roundedPath, type EdgeGeom, type Pt } from "./layout";
import { formatSpan, startEvents, type Tone } from "./sandbox";
import { C, MONO, type Geo, type PanelGeo } from "./scene";
import type { EdgeLook, Hover, Looks, NodeLook } from "./spotlight";
import { machinesOn } from "../../model/world";

const HEAD = 26;
const toneInk: Record<Tone, string> = { ok: C.ink, guard: C.no, order: C.no, sender: C.faint, timer: C.time };
const toneSoft: Record<Tone, string> = { ok: C.okSoft, guard: C.noSoft, order: C.noSoft, sender: "#f1efeb", timer: C.timeSoft };

function edgeStroke(l: EdgeLook): { color: string; width: number; dash: string } {
  if (l.role === "next") {
    const t = l.tone ?? "ok";
    if (l.aimed) return { color: toneInk[t], width: 2, dash: t === "ok" ? "none" : "4 3" };
    return { color: t === "ok" ? "#4a4540" : toneInk[t], width: 1.35, dash: t === "ok" ? "none" : t === "timer" ? "1.5 3" : "4 3" };
  }
  if (l.role === "arrived") return { color: C.warm, width: 1.5, dash: "none" };
  if (l.role === "in") return { color: C.inward, width: 1.5, dash: "none" };
  if (l.role === "out" || l.role === "hovered") return { color: C.ink, width: l.role === "hovered" ? 2 : 1.4, dash: "none" };
  // The dots carry a route; the line under them steps back.
  if (l.role === "route") return { color: C.muted, width: 1, dash: "none" };
  return { color: C.ink, width: 1.1, dash: "none" };
}

function labelInk(l: EdgeLook): string {
  if (l.role === "next") return l.tone && l.tone !== "ok" ? toneInk[l.tone] : C.ink;
  if (l.role === "arrived") return "#a8743a";
  if (l.role === "in") return C.inward;
  if (l.role === "plain") return C.muted;
  return C.ink;
}

/** Who sends an edge's event, said briefly: a role, "◷ 20s", or "↗ version". */
function senderText(scenario: Scenario, machine: string, from: string, event: string): string {
  const m = manifest(scenario, machine);
  const by = senderOf(m, event, from);
  if (by === "timer") {
    const after = stateOf(m, from)?.timers.find((t) => t.event === event)?.after;
    return after !== undefined ? `◷ ${formatSpan(after)}` : "◷";
  }
  if (isLinkEvent(scenario, m, event)) return `↗ ${by}`;
  return by;
}

const senderWidth = (s: string) => Math.ceil(s.length * 5.1 + 8);

export function Diagram({ geo, scenario, focus, looks, hover }: { geo: Geo; scenario: Scenario; focus: string; looks: Looks; hover?: Hover }) {
  const focusMachines = machinesOn(scenario, focus).map((m) => m.name);
  return (
    <svg className="spx-dia" width={geo.W} height={geo.H} style={{ position: "absolute", inset: 0, pointerEvents: "none" }}>
      <rect width={geo.W} height={geo.H} fill={C.paper} />
      <g transform={translate(geo.ox, geo.oy) + scale(geo.s)}>
        {geo.panels.map((p) => (
          <Panel key={p.machine} p={p} scenario={scenario} look={looks[p.machine]} ghostBirth={focusMachines.includes(p.machine) && startEvents(scenario, manifest(scenario, p.machine)).length > 0} hovered={hover?.machine === p.machine} />
        ))}
      </g>
    </svg>
  );
}

function Panel({ p, scenario, look, ghostBirth }: { p: PanelGeo; scenario: Scenario; look?: Looks[string]; ghostBirth: boolean; hovered: boolean }) {
  if (!look) return null;
  const m = manifest(scenario, p.machine);
  const pts = (e: EdgeGeom): Pt[] => e.points.map((q) => ({ x: q.x, y: q.y + p.top }));
  // Lit edges draw last, so they cross over the ghosts.
  const order = [...p.layout.edges].sort((a, b) => (look.edges[a.id]?.o ?? 0) - (look.edges[b.id]?.o ?? 0));
  return (
    <g transform={translate(p.x, p.y)}>
      <rect transform={translate(0, HEAD)} width={p.w} height={p.h - HEAD} rx={14} fill={C.panel} stroke={C.frame} />
      <text transform={translate(2, 17)} fontSize={15} fontWeight={650} fill={C.text}>
        {p.head}
        <tspan dx={p.head ? 8 : 0} fontSize={11.5} fontWeight={400} fontFamily={MONO} fill={C.muted}>
          {p.sub ?? ""}
        </tspan>
      </text>

      {/* The trail: every step this row has taken here, warm and faint; the last one a little stronger. */}
      {p.layout.edges.map((e) => {
        const l = look.edges[e.id];
        return (
          <path key={`tr-${e.id}`} className="f" d={roundedPath(pts(e))} fill="none" stroke={C.warm} strokeWidth={5} strokeLinecap="round" strokeLinejoin="round" style={{ opacity: l?.trail === 2 ? 0.42 : l?.trail === 1 ? 0.22 : 0 }} />
        );
      })}

      {order.map((e) => {
        const l = look.edges[e.id];
        const s = edgeStroke(l);
        const P = pts(e);
        return (
          <g key={e.id} className="f" style={{ opacity: l.o }}>
            <path className="s" d={roundedPath(P)} fill="none" style={{ stroke: s.color, strokeWidth: s.width }} strokeDasharray={s.dash} />
            <path className="s" d={arrowHead(P)} style={{ fill: s.color }} />
            {/* The hovered route: a dotted walk over the arrows, from the token to the pointer. */}
            <path d={roundedPath(P)} fill="none" stroke={C.ink} strokeWidth={3} strokeLinecap="round" strokeDasharray="0.1 5.5" style={{ opacity: l.role === "route" ? 0.9 : 0, transition: "opacity .25s" }} />
          </g>
        );
      })}

      {Object.values(p.layout.nodes).map((n) => {
        if (n.start)
          return <circle key={n.kind} transform={translate(n.x + n.w / 2, n.y + p.top + n.h / 2)} r={ghostBirth ? 0 : 5} fill={C.faint} />;
        const l = look.nodes[n.kind] as NodeLook;
        const timers = stateOf(m, n.kind)?.timers ?? [];
        const tone = l.next;
        const refused = !!tone && tone !== "ok";
        return (
          // Box and name fade separately: a ghost's name stays just legible, so the shape can be learned.
          <g key={n.kind} transform={translate(n.x, n.y + p.top)}>
            <g className="f" style={{ opacity: l.o }}>
            {/* Refused next moves wear a dashed ring in the refusal's colour. */}
            <rect transform={translate(-4, -4)} width={n.w + 8} height={n.h + 8} rx={14} fill="none" stroke={tone ? toneInk[tone] : C.ink} strokeWidth={l.aimed ? 1.8 : 1.2} strokeDasharray={tone === "timer" ? "1.5 3" : "4 3"} style={{ opacity: refused && !l.silhouette ? (l.aimed ? 1 : 0.75) : 0, transition: "opacity .3s" }} />
            <rect className="s" width={n.w} height={n.h} rx={10} style={{ fill: l.aimed ? toneSoft[tone ?? "ok"] : l.current ? "#fff" : C.node, stroke: l.current ? "#8b857d" : l.hovered ? C.ink : C.nodeLine, strokeWidth: l.current || l.hovered ? 1.4 : 1 }} />
            {n.final && <rect transform={translate(3.5, 3.5)} width={n.w - 7} height={n.h - 7} rx={7} fill="none" stroke={C.nodeLine} />}
            </g>
            <g className="nm" style={{ transform: `translate(${n.w / 2}px, ${l.occupied ? 19 : n.h / 2 + 4.5}px)`, opacity: l.silhouette || l.o === 0 ? 0 : Math.min(1, l.o + 0.2) }}>
              <text textAnchor="middle" fontSize={12.5} fontWeight={l.current || l.hovered ? 620 : 520} fill={refused ? "#6d675f" : n.final ? C.muted : C.text}>
                {n.kind}
              </text>
              {timers.length > 0 && (
                <text transform={translate(n.kind.length * 3.6 + 9, 0)} textAnchor="middle" fontSize={11} fill={C.time} opacity={0.9}>
                  ◷
                </text>
              )}
            </g>
          </g>
        );
      })}

      {order.map((e) => {
        const l = look.edges[e.id];
        if (!e.label) return null;
        const text = e.events.join(" · ");
        const w = labelWidth(text);
        const sender = l.sender ? senderText(scenario, p.machine, e.from, l.event ?? e.events[0]) : "";
        const sw = sender ? senderWidth(sender) : 0;
        const link = e.events.every((ev) => isLinkEvent(scenario, m, ev));
        const ink = labelInk(l);
        const x0 = e.label.x + e.label.w / 2 - w / 2;
        // The sender sits after the event, or under it where the panel ends.
        const ly = e.label.y, lh = e.label.h;
        const hits = (x1: number, x2: number) => x2 > p.w - 6 || Object.values(p.layout.nodes).some((n) => x1 < n.x + n.w && x2 > n.x && ly < n.y + n.h && ly + lh > n.y);
        const under = !!sender && hits(x0 + w, x0 + w + sw);
        return (
          <g key={`lb-${e.id}`} className="f" transform={translate(x0, e.label.y + p.top)} style={{ opacity: l.label ? 1 : 0 }}>
            <rect transform={translate(-3, -2)} width={w + 6 + (under ? 0 : sw)} height={e.label.h + 4 + (under ? 10 : 0)} rx={4} fill={C.panel} />
            <text className="s" transform={translate(w / 2, 10.5)} textAnchor="middle" fontFamily={MONO} fontSize={9.5} fontWeight={l.role === "plain" ? 400 : 550} fontStyle={link ? "italic" : "normal"} style={{ fill: ink }} textDecoration={l.role === "next" && (l.tone === "guard" || l.tone === "order") ? "line-through" : undefined}>
              {text}
            </text>
            {sender && (
              <text transform={under ? translate(w / 2, 21) : translate(w + 3, 10)} textAnchor={under ? "middle" : "start"} fontSize={8.5} fill={C.faint} fontFamily={MONO}>
                {sender}
              </text>
            )}
            {l.step !== undefined && (
              <g transform={translate(-12, 6.5)}>
                <circle r={6.5} fill={C.ink} />
                <text transform={translate(0, 3)} textAnchor="middle" fontSize={8.5} fontWeight={650} fill="#fff">
                  {l.step}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </g>
  );
}

// ---------- hit testing ----------

function segDist(px: number, py: number, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

/** What's under a point on the canvas: a state, an edge (or its label), or nothing. */
export function hitTest(geo: Geo, looks: Looks, cx: number, cy: number): Hover | undefined {
  const x = (cx - geo.ox) / geo.s, y = (cy - geo.oy) / geo.s;
  const tol = 6 / geo.s;
  for (const p of geo.panels) {
    const look = looks[p.machine];
    if (!look) continue;
    const lx = x - p.x, ly = y - p.y - p.top;
    if (lx < -10 || ly < -10 || lx > p.w + 10 || ly > p.h + 10) continue;
    for (const n of Object.values(p.layout.nodes)) {
      if (n.start || (look.nodes[n.kind]?.o ?? 0) < 0.12) continue;
      if (lx >= n.x - 3 && lx <= n.x + n.w + 3 && ly >= n.y - 3 && ly <= n.y + n.h + 3) return { machine: p.machine, kind: n.kind };
    }
    let best: { id: string; d: number } | undefined;
    for (const e of p.layout.edges) {
      if ((look.edges[e.id]?.o ?? 0) < 0.05) continue;
      if (e.label) {
        const w = labelWidth(e.events.join(" · "));
        const x0 = e.label.x + e.label.w / 2 - w / 2;
        if (lx >= x0 - 3 && lx <= x0 + w + 3 && ly >= e.label.y - 3 && ly <= e.label.y + e.label.h + 3) return { machine: p.machine, edge: e.id };
      }
      for (let i = 1; i < e.points.length; i++) {
        const d = segDist(lx, ly, e.points[i - 1], e.points[i]);
        if (d < tol && (!best || d < best.d)) best = { id: e.id, d };
      }
    }
    if (best) return { machine: p.machine, edge: best.id };
  }
  return undefined;
}

/** Where a state or an edge's label sits on screen, for the hover card. */
export function anchorOf(geo: Geo, h: Hover): { x: number; y: number; below: number; side?: { left: number; right: number } } | undefined {
  const p = geo.panels.find((q) => q.machine === h.machine);
  if (!p) return;
  const at = (x: number, y: number) => ({ x: geo.ox + (p.x + x) * geo.s, y: geo.oy + (p.y + p.top + y) * geo.s });
  if (h.kind) {
    const n = p.layout.nodes[h.kind];
    if (!n) return;
    const top = at(n.x + n.w / 2, n.y);
    return { ...top, below: at(0, n.y + n.h).y };
  }
  const e = p.layout.edges.find((x) => x.id === h.edge);
  if (!e) return;
  if (e.label) {
    const w = labelWidth(e.events.join(" · "));
    const c = at(e.label.x + e.label.w / 2, e.label.y + e.label.h / 2);
    return { ...c, below: c.y, side: { left: c.x - (w / 2 + 34) * geo.s, right: c.x + (w / 2 + 34) * geo.s } };
  }
  const mid = e.points[Math.floor(e.points.length / 2)];
  const c = at(mid.x, mid.y);
  return { ...c, below: c.y, side: { left: c.x - 12, right: c.x + 12 } };
}
