// A machine at thumbnail size: a dot per state in the same columns and lanes
// as the full drawing, so its shape is the one you learn there. With counts,
// each state says how many rows are in it. With a token, where one row is.
import { plan } from "./layout";
import type { Counts, Manifest } from "./types";
import { human } from "./words";

type Props = {
  manifest: Manifest;
  path?: string[];
  counts?: Counts | null;
  token?: string;
  /** Names under the dots, and room for them. */
  names?: boolean;
  hrefOf?: (kind: string) => string;
};

// With names: a column per state across, room for its name under it.
const NAMED = { dx: 124, padX: 50 };

/** How wide a machine is drawn with names, for a card that has to make room for it. */
export function namedWidth(manifest: Manifest, path?: string[]) {
  const { kinds, col } = plan(manifest, path);
  return NAMED.padX * 2 + Math.max(...kinds.map((kind) => col[kind])) * NAMED.dx;
}

// About how wide a name is at 11.5px, a little over so no line peeks past its ends.
const nameWidth = (kind: string) => human(kind).length * 6.4 + 8;

export function Mini({ manifest, path, counts, token, names, hrefOf }: Props) {
  const { kinds, final, spine, col, lane } = plan(manifest, path);
  const [dx, dy, r] = names ? [NAMED.dx, 54, 5.5] : [34, 11, 3.4];
  const pad = names ? { x: NAMED.padX, top: 28, bottom: 26 } : { x: 5, top: 5, bottom: 5 };
  const lanes = kinds.map((kind) => lane[kind]);
  const [top, bottom] = [Math.min(0, ...lanes), Math.max(0, ...lanes)];
  const at = (kind: string) => ({ x: pad.x + col[kind] * dx, y: pad.top + (lane[kind] - top) * dy });
  const width = pad.x * 2 + Math.max(...kinds.map((kind) => col[kind])) * dx;
  const height = pad.top + pad.bottom + (bottom - top) * dy;
  // Off the path, a state hangs from the first state that leads to it: down its column, then across.
  const stems = kinds
    .filter((kind) => !spine.includes(kind))
    .flatMap((kind) => {
      const into = manifest.transitions.filter((item) => item.to === kind && item.from !== "start" && item.from !== kind);
      // From the last state on the path that leads to it, so the stem is short and crosses nothing.
      const from = into.filter((item) => spine.includes(item.from)).sort((a, b) => col[b.from] - col[a.from])[0] ?? into[0];
      if (!from) return [];
      const [a, b] = [at(from.from), at(kind)];
      return [{ kind, d: a.x === b.x ? `M${a.x},${a.y} V${b.y}` : `M${a.x},${a.y} V${b.y - Math.sign(b.y - a.y) * 6} Q${a.x},${b.y} ${a.x + 6},${b.y} H${b.x}` }];
    });
  const text = (kind: string) => {
    const count = counts?.counts[kind] ?? 0;
    return counts?.capped && count >= counts.limit ? `${count}+` : String(count);
  };
  return (
    <svg className={`mv-mini ${names ? "named" : ""}`} width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
      <path className="mv-mini-spine" d={spine.map((kind, index) => `${index ? "L" : "M"}${at(kind).x},${at(kind).y}`).join(" ")} />
      {stems.map((stem) => (
        <path key={stem.kind} className="mv-mini-stem" d={stem.d} />
      ))}
      {kinds.map((kind) => {
        const { x, y } = at(kind);
        const count = counts?.counts[kind] ?? 0;
        const on = kind === token || count > 0;
        const dot = (
          <g className={`mv-mini-state ${on ? "on" : ""} ${kind === token ? "token" : ""} ${final.has(kind) ? "final" : ""}`}>
            {!names && <title>{human(kind)}</title>}
            {names && <rect className="mv-mini-hit" x={x - dx / 2 + 4} y={y - 25} width={dx - 8} height={50} rx={9} />}
            {names && final.has(kind) && <circle className="mv-mini-ring" cx={x} cy={y} r={r + 3.5} />}
            <circle className="mv-mini-dot" cx={x} cy={y} r={r} />
            {names && count > 0 && (
              <text className="mv-mini-count" x={x} y={y - 12}>
                {text(kind)}
              </text>
            )}
            {names && (
              // A backing the colour of the card, so a line leaving this dot passes behind the whole name, gaps between words too.
              <rect className="mv-mini-name-back" x={x - nameWidth(kind) / 2} y={y + 11} width={nameWidth(kind)} height={14} rx={3} />
            )}
            {names && (
              <text className="mv-mini-name" x={x} y={y + 21}>
                {human(kind)}
              </text>
            )}
          </g>
        );
        return hrefOf ? (
          <a key={kind} href={hrefOf(kind)}>
            {dot}
          </a>
        ) : (
          <g key={kind}>{dot}</g>
        );
      })}
    </svg>
  );
}
