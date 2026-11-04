// The board: one machine's states as columns, or two machines as a matrix.
// Drawn with Dragology. A card's drag spec is built from `inspect`: every
// state the row could move to is a candidate state of the whole board, so
// Dragology previews the board with the card in that column, and refused
// moves are candidates too, which render their guard's reason and drop back
// where they started.
import { useMemo, type ReactNode } from "react";
import { DraggableRenderer, translate, type Draggable } from "dragology";
import { childrenOf, parentOf, rowsOf, stateOf } from "../../model/world";
import type { Row, World } from "../../model/types";
import { TimerGlyph } from "./ui";
import { cellOf, human, lower, nextTimer, orderedStates, primaryMachine, SEP, shortAgo, targetsFor, trunc, wrap, type Axes, type Target } from "./lib";

export type BoardState = {
  cells: Record<string, string>;
  /** What the drag is hovering: shown as a bubble under the card. */
  hint: { rowId: string; cell: string; allowed: boolean; text: string } | null;
  /** Set only on a drop state, read by the parent to open the confirm. */
  drop: { rowId: string; cell: string } | null;
  /** A dropped card waiting for its confirm. */
  pending: string | null;
};

const PAD = 16;
const HEAD_H = 40;
const GAP = 8;
const FINAL_W = 140;
const ROW_HEAD_W = 128;

type Col = { kind: string; x: number; w: number; final: boolean };
type Band = { kind: string | null; y: number; h: number; final: boolean };
type Pos = { x: number; y: number; w: number; h: number; compact: boolean };

export type Layout = {
  cols: Col[];
  bands: Band[];
  pos: Record<string, Pos>;
  more: { cell: string; x: number; y: number; n: number }[];
  width: number;
  height: number;
};

function cardHeight(axes: Axes) {
  return axes.down ? 44 : 52;
}

export function layoutBoard(world: World, rows: Row[], axes: Axes, state: BoardState, avail: { w: number; h: number }, focus: string[]): Layout {
  const across = orderedStates(axes.across);
  const down = axes.down ? orderedStates(axes.down) : [null];
  const rowHead = axes.down ? ROW_HEAD_W : 0;
  const finals = across.filter((s) => s.final).length;
  const lives = across.length - finals;
  const room = avail.w - PAD * 2 - rowHead - finals * (FINAL_W + GAP);
  const liveW = Math.max(axes.down ? 138 : 150, Math.min(230, Math.floor(room / Math.max(1, lives)) - GAP));
  const cols: Col[] = [];
  let x = PAD + rowHead;
  for (const s of across) {
    const w = s.final ? FINAL_W : liveW;
    cols.push({ kind: s.kind, x, w, final: s.final });
    x += w + GAP;
  }
  const width = x - GAP + PAD;

  // Which rows sit in which cell, oldest first.
  const inCell = new Map<string, Row[]>();
  for (const r of rows) {
    const c = state.cells[r._id];
    if (!c) continue;
    inCell.set(c, [...(inCell.get(c) ?? []), r]);
  }
  const ch = cardHeight(axes);
  const pos: Record<string, Pos> = {};
  const more: Layout["more"] = [];
  const bands: Band[] = [];
  let y = PAD + HEAD_H;
  for (const d of down) {
    const bandFinal = !!d?.final;
    let bandH = 0;
    const placed: { col: Col; list: Row[]; compact: boolean; hidden: number }[] = [];
    for (const col of cols) {
      const cell = `${col.kind}${SEP}${d?.kind ?? ""}`;
      const all = inCell.get(cell) ?? [];
      const compact = col.final || bandFinal;
      const cap = compact ? 6 : 12;
      let list = all.slice(0, cap);
      for (const id of focus) {
        const r = all.find((a) => a._id === id);
        if (r && !list.includes(r)) list = [...list.slice(0, cap - 1), r];
      }
      const hidden = all.length - list.length;
      const h = compact ? 24 : ch;
      const stack = list.length * (h + 6) + (hidden ? 18 : 0);
      bandH = Math.max(bandH, stack + 12);
      placed.push({ col, list, compact, hidden });
    }
    const minH = axes.down ? (bandFinal ? 36 : 54) : Math.max(260, avail.h - y - PAD - 8);
    bandH = Math.max(bandH, minH);
    for (const p of placed) {
      const h = p.compact ? 24 : ch;
      p.list.forEach((r, i) => {
        pos[r._id] = { x: p.col.x + 6, y: y + 6 + i * (h + 6), w: p.col.w - 12, h, compact: p.compact };
      });
      if (p.hidden) more.push({ cell: `${p.col.kind}${SEP}${d?.kind ?? ""}`, x: p.col.x + 10, y: y + 6 + p.list.length * (h + 6) + 12, n: p.hidden });
    }
    bands.push({ kind: d?.kind ?? null, y, h: bandH, final: bandFinal });
    y += bandH + (axes.down ? 6 : 0);
  }
  return { cols, bands, pos, more, width, height: y + PAD };
}

// ---------- the pieces ----------

type Props = {
  world: World;
  table: string;
  axes: Axes;
  reachable: Set<string> | null;
  selected: string | null;
  flash: Set<string>;
  pending: { rowId: string; cell: string } | null;
  avail: { w: number; h: number };
  onSelect: (rowId: string) => void;
  onDrop: (rowId: string, target: Target) => void;
  onDragging: (dragging: boolean) => void;
  /** The confirm popover, placed beside the pending card. */
  overlay?: ReactNode;
};

export function Board(props: Props) {
  const { world, table, axes, reachable, selected, flash, pending, avail } = props;
  const rows = useMemo(() => rowsOf(world, table), [world, table]);

  // Every card's targets, worked out once per world rather than per frame.
  const targets = useMemo(() => {
    const map = new Map<string, Target[]>();
    for (const r of rows) map.set(r._id, targetsFor(world, r, axes));
    return map;
  }, [world, rows, axes]);

  const state = useMemo<BoardState>(() => {
    const cells: Record<string, string> = {};
    for (const r of rows) cells[r._id] = cellOf(r.states, axes);
    if (pending) cells[pending.rowId] = pending.cell;
    return { cells, hint: null, drop: null, pending: pending?.rowId ?? null };
  }, [rows, axes, pending]);

  const live = (r: Row) => [axes.across, axes.down].some((m) => m && r.states[m.name] && !stateOf(m, r.states[m.name].kind)?.final);

  // The largest the board gets in any preview, so the SVG never clips.
  const size = useMemo(() => {
    const base = layoutBoard(world, rows, axes, state, avail, []);
    return { w: base.width, h: base.height };
  }, [world, rows, axes, state, avail]);

  const draggable: Draggable<BoardState> = ({ state: s, d, draggedId }) => {
    const draggedRow = draggedId?.startsWith("card-") ? draggedId.slice(5) : s.hint?.rowId ?? null;
    const focus = [s.hint?.rowId, s.pending, selected].filter(Boolean) as string[];
    const L = layoutBoard(world, rows, axes, s, avail, focus);
    const dragTargets = draggedRow ? targets.get(draggedRow) ?? [] : [];
    const byCell = new Map(dragTargets.map((t) => [t.cell, t]));
    const counts = new Map<string, number>();
    for (const c of Object.values(s.cells)) counts.set(c, (counts.get(c) ?? 0) + 1);
    const colCount = (kind: string) => [...counts].filter(([c]) => c.split(SEP)[0] === kind).reduce((a, [, n]) => a + n, 0);
    const bandCount = (kind: string) => [...counts].filter(([c]) => c.split(SEP)[1] === kind).reduce((a, [, n]) => a + n, 0);

    return (
      <g>
        {/* Column heads */}
        {L.cols.map((col) => (
          <g id={`head-${table}-${col.kind}`} transform={translate(col.x, PAD)}>
            {col.final && <circle transform={translate(6, 15)} r={4.5} fill="none" stroke="#a8a297" strokeWidth={1.2} />}
            {col.final && <circle transform={translate(6, 15)} r={2.2} fill="#a8a297" />}
            <text transform={translate(col.final ? 16 : 2, 19)} fontSize={col.final ? 12 : 13} fontWeight={col.final ? 500 : 600} fill={col.final ? "#8f897e" : "#2b2823"}>
              {trunc(human(col.kind), col.final ? 11 : 20)}
            </text>
            <text transform={translate(col.w - 4, 19)} textAnchor="end" fontSize={12} fill="#a8a297" style={{ fontVariantNumeric: "tabular-nums" }}>
              {colCount(col.kind) || ""}
            </text>
          </g>
        ))}

        {/* Row heads, for a matrix */}
        {axes.down &&
          L.bands.map((band) => (
            <g id={`band-${table}-${band.kind}`} transform={translate(PAD, band.y)}>
              {band.final && <circle transform={translate(5, 18)} r={4.5} fill="none" stroke="#a8a297" strokeWidth={1.2} />}
              {band.final && <circle transform={translate(5, 18)} r={2.2} fill="#a8a297" />}
              <text transform={translate(band.final ? 15 : 0, 22)} fontSize={band.final ? 12 : 13} fontWeight={band.final ? 500 : 600} fill={band.final ? "#8f897e" : "#2b2823"}>
                {trunc(human(band.kind!), 13)}
              </text>
              <text transform={translate(ROW_HEAD_W - 14, 22)} textAnchor="end" fontSize={12} fill="#a8a297">
                {bandCount(band.kind!) || ""}
              </text>
            </g>
          ))}

        {/* Cells: possible ones are a soft tile, impossible ones nothing */}
        {L.bands.map((band) =>
          L.cols.map((col) => {
            const cell = `${col.kind}${SEP}${band.kind ?? ""}`;
            const possible = !reachable || reachable.has(cell) || counts.has(cell);
            const t = byCell.get(cell);
            const hovered = s.hint?.cell === cell;
            const fill = t?.allowed ? (hovered ? "#dce8fb" : "#edf3fd") : possible ? (col.final || band.final ? "#f1efea" : "#f4f2ed") : "none";
            const stroke = t?.allowed ? (hovered ? "#3d72d6" : "#a9c3ee") : t ? (hovered ? "#b9b2a5" : "#d9d4ca") : "none";
            return (
              <g id={cellId(table, col.kind, band.kind)} dragologyZIndex={-1} transform={translate(col.x, band.y)}>
                {(possible || t) && <rect width={col.w} height={band.h} rx={10} fill={fill} stroke={stroke} strokeWidth={hovered ? 1.5 : 1} strokeDasharray={t && !t.allowed ? "4 4" : undefined} />}
                {t && !t.allowed && (
                  <g transform={translate(col.w - 16, 14)} opacity={0.7}>
                    <rect transform={translate(-4, -1)} width={8} height={6} rx={1.5} fill="#a8a297" />
                    <path d="M -2.5 -1 v -2 a 2.5 2.5 0 0 1 5 0 v 2" fill="none" stroke="#a8a297" strokeWidth={1.3} />
                  </g>
                )}
              </g>
            );
          }),
        )}

        {L.more.map((m) => (
          <text id={`more-${table}-${m.cell.replace(SEP, "-")}`} transform={translate(m.x, m.y)} fontSize={11} fill="#a8a297">
            +{m.n} more
          </text>
        ))}

        {/* Where the held card sits in this preview: home (grey) or the
            spot it would land in (blue). Drawn apart from the card, which
            Dragology lifts out to float under the pointer. */}
        {draggedRow && L.pos[draggedRow] && draggedId && (
          <g id={`slot-${table}`} dragologyZIndex={-1} transform={translate(L.pos[draggedRow].x, L.pos[draggedRow].y)}>
            <rect
              width={L.pos[draggedRow].w}
              height={L.pos[draggedRow].h}
              rx={7}
              fill={s.hint?.allowed ? "#f6f9ff" : "none"}
              stroke={s.hint?.allowed ? "#3d72d6" : "#cfc9bd"}
              strokeWidth={1.2}
              strokeDasharray="4 3"
            />
          </g>
        )}

        {/* Cards */}
        {rows
          .filter((r) => L.pos[r._id])
          .map((r) => {
            const p = L.pos[r._id];
            const id = `card-${r._id}`;
            const isDragged = draggedId === id;
            const isPending = s.pending === r._id;
            // Its own timer, else the soonest of its children's (a project waits on its version's).
            const timer = nextTimer(world, r, [axes.across.name, ...(axes.down ? [axes.down.name] : [])]) ?? childrenOf(world, r._id).map((k) => nextTimer(world, k)).filter((t) => t).sort((a, b) => a!.dueAt - b!.dueAt)[0] ?? null;
            const parent = parentOf(world, r);
            const extras = axes.extra.map((m) => (r.states[m.name] ? `${lower(m.name)} ${lower(r.states[m.name].kind)}` : null)).filter(Boolean);
            const since = Math.max(...[axes.across, axes.down].filter((m) => m && r.states[m.name]).map((m) => lastMoved(r, m!.name)));
            const meta = [...extras, liveChild(world, r), parent?.name, shortAgo(world.now - since)].filter(Boolean).join(" · ");
            const canDrag = live(r) && !pending;
            return (
              <g
                id={id}
                transform={translate(p.x, p.y)}
                dragologyZIndex={isDragged ? "/1" : false}
                dragologyOnDrag={canDrag ? () => specFor(d, s, table, r._id, targets.get(r._id) ?? []) : undefined}
                onClick={() => props.onSelect(r._id)}
                style={{ cursor: canDrag ? "grab" : "pointer" }}
              >
                {/* Every card has the same children in the same order, so
                    Dragology can tween a full card into a compact one. Bits
                    that come and go (hint, timer) are their own id'd layers. */}
                <rect className={flash.has(r._id) ? "eb-flash" : undefined} transform={translate(-3, -3)} width={p.w + 6} height={p.h + 6} rx={10} fill={flash.has(r._id) ? "#fbe7a6" : "none"} />
                <rect
                  width={p.w}
                  height={p.h}
                  rx={7}
                  fill={isPending ? "#f6f9ff" : p.compact ? "#fbfaf8" : "#fff"}
                  stroke={isPending ? "#3d72d6" : selected === r._id ? "#2b2823" : p.compact ? "#e6e2da" : "#e2ded5"}
                  strokeWidth={isPending || selected === r._id ? 1.5 : 1}
                  strokeDasharray={isPending ? "4 3" : undefined}
                  style={{ filter: p.compact ? undefined : isDragged ? "drop-shadow(0 8px 18px rgba(40,32,20,.18))" : "drop-shadow(0 1px 1.5px rgba(40,32,20,.06))" }}
                />
                <text transform={translate(p.compact ? 9 : 10, p.compact ? 16 : axes.down ? 18 : 19)} fontSize={p.compact ? 11.5 : 13} fontWeight={p.compact ? 400 : 550} fill={p.compact ? "#6f695f" : "#2b2823"}>
                  {p.compact ? trunc(r.name, Math.floor((p.w - 16) / 6.2)) : trunc(r.name, Math.floor((p.w - (timer ? 30 : 16)) / 7.4))}
                  {/* A final card is one line: its name, then whose it is. */}
                  <tspan fill="#aaa499">{p.compact && parent && r.name.length < (p.w - 30) / 6.2 ? " " + trunc(parent.name, Math.floor((p.w - 30) / 6.2) - r.name.length) : ""}</tspan>
                </text>
                <text transform={translate(10, p.h - (axes.down ? 10 : 11))} fontSize={11} fill="#958f84">
                  {p.compact ? "" : trunc(meta, Math.floor((p.w - 18) / 5.9))}
                </text>
                {/* What a drop here would send, or why it can't: it rides under
                    the held card, so it's read where the eye already is. */}
                {s.hint && s.hint.rowId === r._id && (
                  <g id={`hint-${r._id}`} transform={translate(0, p.h + 6)}>
                    <Bubble text={s.hint.text} allowed={s.hint.allowed} width={s.hint.allowed ? Math.min(260, s.hint.text.length * 7 + 22) : Math.max(p.w, 200)} />
                  </g>
                )}
                {timer && !p.compact && (
                  <g id={`timer-${r._id}`} transform={translate(p.w - 15, 15)}>
                    <TimerGlyph progress={timer.progress} r={5} overdue={timer.dueAt <= world.now} />
                  </g>
                )}
              </g>
            );
          })}

      </g>
    );
  };

  const pendingPos = pending ? layoutBoard(world, rows, axes, state, avail, [pending.rowId]).pos[pending.rowId] : null;
  const overlayLeft = pendingPos ? (pendingPos.x + pendingPos.w + 300 > size.w ? Math.max(8, pendingPos.x - 288) : pendingPos.x + pendingPos.w + 10) : 0;

  return (
    <div className="eb-board-canvas" style={{ width: size.w, height: size.h }}>
    <DraggableRenderer
      draggable={draggable}
      state={state}
      width={size.w}
      height={size.h}
      onDropState={(s) => {
        props.onDragging(false);
        if (!s.drop) return;
        const t = targets.get(s.drop.rowId)?.find((x) => x.cell === s.drop!.cell);
        if (t?.allowed) props.onDrop(s.drop.rowId, t);
      }}
      onDragStatus={(st) => props.onDragging(st.type === "dragging")}
    />
      {pendingPos && props.overlay && (
        <div className="eb-pop-anchor" style={{ left: overlayLeft, top: Math.max(8, pendingPos.y - 6) }}>
          {props.overlay}
        </div>
      )}
    </div>
  );
}

function Bubble({ text, allowed, width }: { text: string; allowed: boolean; width: number }) {
  const lines = allowed ? [text] : wrap(text, Math.floor((width - 34) / 6.3));
  const h = lines.length * 15 + 12;
  return (
    <g>
      <rect width={width} height={h} rx={7} fill={allowed ? "#3d72d6" : "#fff"} stroke={allowed ? "none" : "#d9d4ca"} style={{ filter: "drop-shadow(0 4px 10px rgba(40,32,20,.12))" }} />
      {!allowed && (
        <g transform={translate(14, 16)}>
          <rect transform={translate(-4, -1)} width={8} height={6} rx={1.5} fill="#8f897e" />
          <path d="M -2.5 -1 v -2 a 2.5 2.5 0 0 1 5 0 v 2" fill="none" stroke="#8f897e" strokeWidth={1.3} />
        </g>
      )}
      {/* Up to four lines, written out: Dragology wants no React keys. */}
      <text transform={translate(allowed ? 10 : 26, 18)} fontSize={12} fill={allowed ? "#fff" : "#4b463f"} fontWeight={allowed ? 550 : 400}>
        {lines[0]}
        {lines[1] && <tspan x={0} dy={15}>{lines[1]}</tspan>}
        {lines[2] && <tspan x={0} dy={15}>{lines[2]}</tspan>}
        {lines[3] && <tspan x={0} dy={15}>{lines.slice(3).join(" ")}</tspan>}
      </text>
    </g>
  );
}

/** The newest child still in a live state, as "v2 building": what the row is waiting on. */
function liveChild(world: World, r: Row): string | null {
  for (const k of childrenOf(world, r._id).reverse()) {
    const m = primaryMachine(world, k.table);
    const st = m && k.states[m.name];
    if (st && !stateOf(m, st.kind)?.final) return `${k.name} ${lower(st.kind)}`;
  }
  return null;
}

function lastMoved(r: Row, machine: string) {
  for (let i = r.history.length - 1; i >= 0; i--) if (r.history[i].machine === machine && !r.history[i].refused) return r.history[i].at;
  return r.createdAt;
}

type D = Parameters<Draggable<BoardState>>[0]["d"];

/**
 * Each target is a drop zone: a pointer inside a cell picks that cell. An
 * allowed one previews the board with the card moved in (the rest of the
 * column makes room) and drops into a pending confirm; a refused one leaves
 * the card where it is, shows why, and drops back home.
 */
function specFor(d: D, s: BoardState, table: string, rowId: string, targets: Target[]) {
  const base: BoardState = { ...s, hint: null, drop: null };
  if (!targets.length) return d.fixed(base);
  const specs = targets.map((t) => {
    const [a, b] = t.cell.split(SEP);
    const zone = cellId(table, a, b || null);
    const text = t.allowed ? t.options.map((o) => human(o.event)).join(" or ") : t.reason ?? "Not allowed";
    const hint = { rowId, cell: t.cell, allowed: t.allowed, text };
    if (!t.allowed) return d.dropTarget(zone, { ...base, hint }).onDrop(base);
    const preview: BoardState = { ...base, cells: { ...base.cells, [rowId]: t.cell }, hint };
    return d.dropTarget(zone, preview).onDrop({ ...preview, hint: null, drop: { rowId, cell: t.cell } });
  });
  return d.closest(specs).whenFar(base, { gap: 1 }).withFloating().withBranchTransition(140);
}

function cellId(table: string, a: string, b: string | null) {
  return `cell-${table}-${a}-${b ?? "x"}`;
}
