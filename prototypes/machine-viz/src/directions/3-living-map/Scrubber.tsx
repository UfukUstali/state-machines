// Time along the bottom. The handle is a Dragology `d.vary` on a 0..1
// position, over a histogram of when things happened. The axis is mostly
// "by step" rather than by clock time (quiet days shrink, busy minutes
// stretch), so every part of the bar replays something.

import { DraggableRenderer, inOrder, param, translate, type Draggable } from "dragology";
import { useMemo } from "react";

type S = { t: number };
const BINS = 140;
const CLOCK_SHARE = 0.2; // how much of the axis is plain clock time

export function Scrubber({ width, start, now, times, t, onScrub }: { width: number; start: number; now: number; times: number[]; t: number; onScrub: (t: number) => void }) {
  const span = Math.max(1, now - start);
  // pos(t) = a blend of clock time and the share of steps already taken.
  const axis = useMemo(() => {
    const n = Math.max(1, times.length);
    const rank = (x: number) => {
      let lo = 0, hi = times.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (times[mid] <= x) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    };
    const pos = (x: number) => CLOCK_SHARE * ((x - start) / span) + (1 - CLOCK_SHARE) * (rank(x) / n);
    const time = (p: number) => {
      let lo = start, hi = now;
      for (let i = 0; i < 40; i++) {
        const mid = (lo + hi) / 2;
        if (pos(mid) < p) lo = mid;
        else hi = mid;
      }
      return hi;
    };
    return { pos, time };
  }, [times, start, span, now]);

  const bins = useMemo(() => {
    const b = new Array(BINS).fill(0);
    for (const x of times) b[Math.min(BINS - 1, Math.floor(axis.pos(x) * BINS))]++;
    return b;
  }, [times, axis]);
  // Square root, so the burst of births at the start doesn't flatten the rest.
  const max = Math.sqrt(Math.max(1, ...bins));
  const W = Math.max(100, width);
  const bw = W / BINS;
  const state = useMemo(() => ({ t: axis.pos(t) }), [t, axis]);

  const draggable: Draggable<S> = ({ state, d }) => {
    const hx = state.t * W;
    return (
      <g>
        <rect width={W} height={30} fill="transparent" />
        {bins.flatMap((c, i) =>
          c ? [<rect id={`lm-bin-${i}`} x={i * bw + 0.5} y={24 - (Math.sqrt(c) / max) * 18} width={Math.max(1, bw - 1)} height={(Math.sqrt(c) / max) * 18 + 1} rx={1} fill={(i + 0.5) * bw <= hx ? "#b5b0a5" : "#e3e0d9"} />] : [],
        )}
        <line x1={0} x2={W} y1={25.5} y2={25.5} className="lm-scrub-base" />
        <g id="lm-scrub-handle" transform={translate(hx, 0)} dragologyOnDrag={() => d.vary(state, param("t"), { constraint: (s) => inOrder([0, s.t, 1]) })}>
          <rect x={-10} y={-2} width={20} height={36} fill="transparent" />
          <line y1={1} y2={30} className="lm-scrub-line" />
          <circle cy={25.5} r={5.5} className="lm-scrub-knob" />
        </g>
      </g>
    );
  };

  const toTime = (s: S) => axis.time(Math.min(1, Math.max(0, s.t)));
  return (
    <div
      className="lm-scrub-track"
      onClick={(e) => {
        if ((e.target as Element).closest("#lm-scrub-handle")) return;
        const box = e.currentTarget.getBoundingClientRect();
        onScrub(axis.time(Math.min(1, Math.max(0, (e.clientX - box.left) / box.width))));
      }}
    >
      <DraggableRenderer draggable={draggable} state={state} onDragState={(s) => onScrub(toTime(s))} onDropState={(s) => onScrub(toTime(s))} width={W} height={32} />
    </div>
  );
}
