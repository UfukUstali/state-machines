// Page 1's second figure: what the live viewer shows, with made-up tea orders moving through the order
// machine on their own. The real drawing with a count on each state, and beside it (under it on a phone) a
// list of orders with a chip for each one's state. Every move is one the rules allow (orderCrowd.ts reads
// them from the manifest), run in the browser: the arrow it took lights up with a dot running along it, the
// counts change, and its row's chip changes with a flash at the same moment.
import { Diagram } from "@viewer/Diagram";
import type { Counts, Manifest } from "@viewer/types";
import { human } from "@viewer/words";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type CSSProperties } from "react";
import { Link } from "../router";
import { CrowdOf, type Crowd, type CrowdMove } from "./orderCrowd";

/** How often something happens: a move every 1.1 to 1.9 seconds. */
const BEAT = 1100;
const BEAT_SPREAD = 800;
/** How long the rows under one that leaves take to slide up into its place. */
const SLIDE = 260;
/** The same crowd every time the page opens, already spread across five of the states. */
const SEED = 14;
const WARM = 30;

type Run = { crowd: Crowd; move: CrowdMove | null };

function useMedia(query: string) {
  const [on, setOn] = useState(() => typeof matchMedia === "function" && matchMedia(query).matches);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia(query);
    const update = () => setOn(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return on;
}

/** Whether the element is on screen and its tab is showing. */
function useSeen(ref: { current: Element | null }) {
  const [onScreen, setOnScreen] = useState(false);
  const [shown, setShown] = useState(() => typeof document === "undefined" || document.visibilityState !== "hidden");
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver !== "function") return setOnScreen(true);
    const io = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
  useEffect(() => {
    const update = () => setShown(document.visibilityState !== "hidden");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return onScreen && shown;
}

export function LiveOrders({ manifest, all, maxGrow, room, onOpenChange }: { manifest: Manifest; all: Manifest[]; maxGrow: number; room?: number; onOpenChange?: (count: number) => void }) {
  // Cancelling is rarer than starting, and most orders are collected before they go cold: the pace of a tea
  // shop. Which moves there are, and the timers, come from the manifest.
  const [crowdOf] = useState(() => new CrowdOf(manifest, { least: 3, most: 6, linger: 3, weights: { CANCEL: 0.2, COLLECT: 1.4 } }));
  const [run, advance] = useReducer((now: Run): Run => {
    const next = crowdOf.step(now.crowd);
    return { crowd: next.crowd, move: next.move };
  }, undefined, (): Run => ({ crowd: crowdOf.start(SEED, WARM), move: null }));
  const [pins, setPins] = useState<string[]>([]);
  const [playing, setPlaying] = useState(true);
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const root = useRef<HTMLDivElement>(null);
  const seen = useSeen(root);
  const running = playing && !still && seen;

  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(advance, BEAT + Math.random() * BEAT_SPREAD);
    return () => clearTimeout(timer);
  }, [running, run]);

  const { crowd, move } = run;
  const counts: Counts = { counts: crowdOf.counts(crowd), capped: false, limit: Infinity, indexed: true };
  // The rows under one that leaves slide up into its place (from where they were drawn last, to where they are).
  const list = useRef<HTMLUListElement>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const items = [...(list.current?.children ?? [])] as HTMLElement[];
    const was = tops.current;
    tops.current = new Map(items.map((item) => [item.dataset.row!, item.offsetTop]));
    if (still) return;
    for (const item of items) {
      const from = was.get(item.dataset.row!);
      if (from !== undefined && from !== item.offsetTop) item.animate([{ transform: `translateY(${from - item.offsetTop}px)` }, { transform: "none" }], { duration: SLIDE, easing: "cubic-bezier(0.33, 1, 0.68, 1)" });
    }
  }, [crowd, still]);
  const press = () => {
    if (still) return advance();
    // Played again, it moves at once rather than after a beat.
    if (!playing) advance();
    setPlaying(!playing);
  };

  return (
    <>
      <div ref={root} className="orders">
        <div className="orders-drawing">
          <Diagram manifest={manifest} all={all} counts={counts} taken={move ? [{ key: String(move.seq), from: move.from, to: move.to }] : undefined} pinned={pins} onPin={setPins} maxGrow={maxGrow} room={room} onOpenChange={onOpenChange} />
        </div>
        <div className="orders-list">
          <p className="orders-head">
            {human(manifest.table)} <span className="mv-total">{crowd.rows.length}</span>
          </p>
          {/* As tall as the most orders there can be, so the page never moves as they come and go. */}
          <ul ref={list} aria-label={`Made-up ${manifest.table}`} style={{ "--most": crowdOf.most } as CSSProperties}>
            {crowd.rows.map((row) => (
              <li key={row.id} data-row={row.id} className="orders-row">
                {row.id === move?.row && <span key={move.seq} className="orders-flash" aria-hidden="true" />}
                <span className="mv-row-name">{row.name}</span>
                <span className={`mv-kind ${crowdOf.isFinal(row.state) ? "final" : ""}`}>{human(row.state)}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="doc-figure-bar orders-bar">
        <button type="button" className="orders-play" onClick={press} aria-label={still ? "Next move" : playing ? "Pause the orders" : "Play the orders"}>
          <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false">
            <g filter="url(#chalk)">{still ? <path d="M4 3.5 L12 9 L4 14.5 Z M14.5 3.5 V14.5" /> : playing ? <path d="M6 3.5 V14.5 M12 3.5 V14.5" /> : <path d="M5 3.5 L14 9 L5 14.5 Z" />}</g>
          </svg>
          {still ? "Next move" : playing ? "Pause" : "Play"}
        </button>
        <Link className="doc-figure-link" href="/playground">
          Try it on a live deployment →
        </Link>
      </div>
    </>
  );
}
