// The chalkboard's hand-drawn pieces: the SVG chalk filters every drawn stroke
// uses, chalk underlines and margin notes for the prose, code blocks with a copy
// button, faint rubbed-out doodles behind the page, and the chalk tray footer.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Draws `in` once the element is mostly on screen, so chalk strokes draw as you read. */
function useDrawn<T extends Element>() {
  const ref = useRef<T>(null);
  const [drawn, setDrawn] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced() || typeof IntersectionObserver !== "function") return setDrawn(true);
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && (setDrawn(true), io.disconnect()), { threshold: 0.6 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, drawn] as const;
}

/** The filters, once per page. `chalk` roughens and grains a group of strokes; `chalk-line` does one thin line. */
export function ChalkDefs() {
  const grain = (seed: number, base: number, alpha: string) => (
    <>
      <feTurbulence type="fractalNoise" baseFrequency={base} numOctaves={2} seed={seed} result="grain" />
      <feColorMatrix in="grain" type="matrix" values={`0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${alpha}`} result="mask" />
    </>
  );
  return (
    <svg className="chalk-defs" aria-hidden="true" focusable="false">
      <filter id="chalk" x="-10%" y="-10%" width="120%" height="120%">
        <feTurbulence type="fractalNoise" baseFrequency="0.03" numOctaves={2} seed={7} result="warp" />
        <feDisplacementMap in="SourceGraphic" in2="warp" scale="2.4" result="wobbly" />
        {grain(2, 1.05, "0 0 0 -1.7 1.6")}
        <feComposite in="wobbly" in2="mask" operator="in" />
      </filter>
      <filter id="chalk-line" filterUnits="userSpaceOnUse" x="-20" y="-20" width="2400" height="80">
        {grain(5, 1.1, "0 0 0 -1.7 1.55")}
        <feComposite in="SourceGraphic" in2="mask" operator="in" />
      </filter>
      <filter id="chalk-ghost" x="-10%" y="-10%" width="120%" height="120%">
        <feGaussianBlur stdDeviation="2.2" />
      </filter>
    </svg>
  );
}

/** A chalk underline under a short phrase. Keep the phrase to a few words: it doesn't wrap. */
export function Mark({ children, color = "yellow" }: { children: ReactNode; color?: "yellow" | "pink" | "green" | "blue" }) {
  const [ref, drawn] = useDrawn<HTMLSpanElement>();
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width));
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  const w = width + 6;
  const y = (n: number) => +(7 + Math.sin(width + n) * 1.2).toFixed(1);
  return (
    <span ref={ref} className={`chalk-mark ${color} ${drawn ? "in" : ""}`}>
      {children}
      {width > 0 && (
        <svg width={w} height={14} aria-hidden="true">
          <g filter="url(#chalk-line)">
            <path pathLength={1} strokeWidth={3.6} d={`M2 ${y(1)} C ${w * 0.3} ${y(2)}, ${w * 0.7} ${y(3) + 1.5}, ${w - 2} ${y(4)}`} />
            <path pathLength={1} strokeWidth={2} opacity={0.7} className="second" d={`M${w * 0.06} ${y(5) + 3} C ${w * 0.4} ${y(6) + 2}, ${w * 0.75} ${y(7) + 3.5}, ${w * 0.94} ${y(8) + 2}`} />
          </g>
        </svg>
      )}
    </span>
  );
}

/** A short handwritten note in the right margin on wide screens, inline below the text on narrow ones. */
export function Note({ children }: { children: ReactNode }) {
  const [ref, drawn] = useDrawn<HTMLElement>();
  return (
    <aside ref={ref} className={`chalk-note ${drawn ? "in" : ""}`}>
      <svg width="46" height="26" viewBox="0 0 46 26" aria-hidden="true">
        <g filter="url(#chalk)">
          <path pathLength={1} d="M44 22 C 30 24, 14 19, 5 6" />
          <path pathLength={1} d="M3 14 L4.5 5 L12.5 8" />
        </g>
      </svg>
      {children}
    </aside>
  );
}

/** Wraps a list so its bullets are pink chalk crosses: for things that get refused. */
export const Refusals = ({ children }: { children: ReactNode }) => <div className="chalk-crosses">{children}</div>;

/** A code block on a slate tablet, with a copy button that says whether it worked. */
export function Pre(props: ComponentProps<"pre">) {
  const ref = useRef<HTMLPreElement>(null);
  const [copy, setCopy] = useState<"idle" | "busy" | "ok" | "failed">("idle");
  useEffect(() => {
    if (copy !== "ok" && copy !== "failed") return;
    const t = setTimeout(() => setCopy("idle"), 1600);
    return () => clearTimeout(t);
  }, [copy]);
  const run = async () => {
    const pre = ref.current;
    if (!pre) return;
    setCopy("busy");
    try {
      await navigator.clipboard.writeText(pre.innerText);
      setCopy("ok");
    } catch {
      setCopy(copyBySelection(pre) ? "ok" : "failed");
    }
  };
  const label = { idle: "copy", busy: "copying…", ok: "copied ✓", failed: "couldn't copy" }[copy];
  return (
    <div className="code-block">
      <pre ref={ref} {...props} />
      <button type="button" className={`code-copy ${copy}`} onClick={run} disabled={copy !== "idle"} aria-live="polite">
        {label}
      </button>
    </div>
  );
}

/** The old way, for browsers without the Clipboard API or without permission to use it. */
function copyBySelection(el: HTMLElement) {
  const selection = getSelection();
  if (!selection) return false;
  const range = document.createRange();
  range.selectNodeContents(el);
  selection.removeAllRanges();
  selection.addRange(range);
  let done = false;
  try {
    done = document.execCommand("copy");
  } catch {
    done = false;
  }
  selection.removeAllRanges();
  return done;
}

/** Rubbed-out doodles from earlier lessons, very faint, at the page's edges. */
export function Ghosts() {
  return (
    <div className="chalk-ghosts" aria-hidden="true">
      <svg style={{ right: "3%", top: 880 }} width="220" height="180" viewBox="0 0 220 180">
        <g filter="url(#chalk-ghost)">
          <path d="M20 40 C 60 20, 120 20, 190 50" />
          <path d="M30 100 L 70 70 L 110 110 L 150 60 L 200 100" />
          <circle cx="60" cy="150" r="20" />
        </g>
      </svg>
      <svg style={{ left: "3%", top: 1900 }} width="230" height="200" viewBox="0 0 230 200">
        <g filter="url(#chalk-ghost)">
          <rect x="20" y="30" width="90" height="44" rx="10" />
          <rect x="120" y="130" width="90" height="44" rx="10" />
          <path d="M70 76 C 80 120, 110 140, 118 150" />
        </g>
      </svg>
      <svg style={{ right: "2%", top: 2500 }} width="200" height="200" viewBox="0 0 200 200">
        <g filter="url(#chalk-ghost)">
          <path d="M20 160 C 70 60, 140 40, 180 30" />
          <path d="M40 40 C 90 100, 120 110, 170 170" />
        </g>
      </svg>
    </div>
  );
}

/** The wooden ledge at the bottom of the board, with chalk and an eraser on it. */
export function Tray() {
  return (
    <footer className="chalk-tray">
      <div className="tray-ledge" aria-hidden="true">
        <div className="tray-in">
          <span className="stick pink" />
          <span className="dust" />
          <span className="stick white" />
          <span className="stick yellow" />
          <span className="tray-eraser" />
        </div>
      </div>
      <p className="tray-foot">@convex-dev/state-machines · early preview</p>
    </footer>
  );
}
