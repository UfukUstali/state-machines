// The chalkboard's hand-drawn pieces: the SVG chalk filters every drawn stroke
// uses, rough chalk frames around code and figures, chalk underlines for the
// prose, a figure's hint in the margin, code blocks with a copy button, and the
// oak chalk tray.
import { useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

const reduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Draws `in` once the element is mostly on screen, so chalk strokes draw as you read. */
export function useDrawn<T extends Element>() {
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

/** The filters, once per page. `chalk` roughens a group of strokes; `chalk-line` grains one thin line; `chalk-box` frames code and figures. */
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
      <filter id="chalk-box" x="0%" y="0%" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves={2} seed={11} result="warp" />
        <feDisplacementMap in="SourceGraphic" in2="warp" scale="1.6" result="wobbly" />
        {grain(5, 1.05, "0 0 0 -1.6 1.5")}
        <feComposite in="wobbly" in2="mask" operator="in" />
      </filter>
    </svg>
  );
}

/** A rough hand-drawn chalk rectangle overlay drawn in real pixels so tall blocks never stretch. */
export function ChalkFrame() {
  const ref = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const parent = ref.current?.parentElement;
    if (!parent) return;
    const measure = () => {
      const rect = parent.getBoundingClientRect();
      const w = Math.round(rect.width);
      const h = Math.round(rect.height);
      setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    if (typeof ResizeObserver !== "function") return;
    const ro = new ResizeObserver(measure);
    ro.observe(parent);
    return () => ro.disconnect();
  }, []);
  const pad = 4;
  const { w, h } = size;
  const r = w + pad;
  const b = h + pad;
  const d = `M ${pad} ${pad + 0.7} Q ${pad + w * 0.5} ${pad - 0.7} ${r} ${pad + 0.5} L ${r + 0.4} ${b - 0.5} Q ${pad + w * 0.48} ${b + 0.8} ${pad - 0.4} ${b - 0.6} Z`;
  return (
    <svg
      ref={ref}
      className="chalk-frame"
      width={w > 0 ? w + pad * 2 : undefined}
      height={h > 0 ? h + pad * 2 : undefined}
      viewBox={w > 0 && h > 0 ? `0 0 ${w + pad * 2} ${h + pad * 2}` : undefined}
      aria-hidden="true"
      focusable="false"
    >
      {w > 0 && h > 0 && (
        <g filter="url(#chalk-box)">
          <rect x={0} y={0} width={w + pad * 2} height={h + pad * 2} fill="transparent" />
          <path d={d} />
        </g>
      )}
    </svg>
  );
}

/** A chalk underline under a short phrase. Keep the phrase to a few words: it doesn't wrap. */
export function Mark({ children, color = "yellow" }: { children: ReactNode; color?: "yellow" | "pink" | "green" | "blue" }) {
  const [ref, drawn] = useDrawn<HTMLSpanElement>();
  const [widthPx, setWidthPx] = useState(0);
  // A phrase wider than its column (a long one on a small phone) wraps, under a plain underline: the drawn one is a single stroke.
  const [isWrapped, setIsWrapped] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    let column = el?.parentElement;
    while (column && getComputedStyle(column).display.startsWith("inline")) column = column.parentElement;
    if (!el || !column) return;
    const block = column;
    const measure = () => {
      // The phrase's width on one line, however it's laid out at the moment: a copy that can't wrap, measured and thrown away.
      const copy = el.cloneNode(true) as HTMLElement;
      copy.querySelector("svg")?.remove();
      copy.style.cssText = "position:absolute;visibility:hidden;white-space:nowrap";
      copy.setAttribute("aria-hidden", "true");
      block.append(copy);
      const oneLinePx = Math.round(copy.getBoundingClientRect().width);
      copy.remove();
      const style = getComputedStyle(block);
      const roomPx = block.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setWidthPx(oneLinePx);
      setIsWrapped(oneLinePx > roomPx);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(block);
    return () => ro.disconnect();
  }, [ref]);
  const w = widthPx + 6;
  const y = (n: number) => +(7 + Math.sin(widthPx + n) * 1.2).toFixed(1);
  return (
    <span ref={ref} className={`chalk-mark ${color} ${drawn ? "in" : ""} ${isWrapped ? "wrapped" : ""}`}>
      {children}
      {widthPx > 0 && !isWrapped && (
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

/**
 * A chalk note in the right margin beside a figure, its arrow running from the words into the figure; `corner`, just
 * above the figure's top right corner instead, without its arrow, where there's no room beside it.
 */
export function MarginPointer({ children, hidden, corner }: { children: ReactNode; hidden?: boolean; corner?: boolean }) {
  const [ref, drawn] = useDrawn<HTMLElement>();
  return (
    <aside ref={ref} className={`chalk-pointer ${drawn ? "in" : ""} ${hidden ? "hide" : ""} ${corner ? "corner" : ""}`} aria-hidden="true">
      <svg width="58" height="30" viewBox="0 0 58 30">
        <g filter="url(#chalk)">
          <path pathLength={1} d="M56 24 C 40 26, 22 22, 6 10" />
          <path pathLength={1} d="M9.9 20.2 L6 10 L16.7 7.9" />
        </g>
      </svg>
      <span>{children}</span>
    </aside>
  );
}

/** What `rehypeCodeFileName` leaves on a code block whose first line named its file. */
type FileNameProps = { "data-file"?: string; "data-file-note"?: string };

/** A file path that may break after any slash, so a long one wraps on a phone instead of running off the side. */
const breakAfterSlashes = (path: string) => path.split("/").flatMap((part, i, all) => (i < all.length - 1 ? [part, "/", <wbr key={i} />] : [part]));

/**
 * A code block on a slate tablet, with a copy button that says whether it worked. A block that named its file gets a
 * header row with the name and its note; the copy button sits in that row.
 */
export function Pre({ "data-file": file, "data-file-note": note, ...props }: ComponentProps<"pre"> & FileNameProps) {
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
    <div className={file ? "code-block chalk-boxed has-file" : "code-block chalk-boxed"}>
      <ChalkFrame />
      {file && (
        <div className="code-head">
          <span className="code-file">{breakAfterSlashes(file)}</span>
          {note && <span className="code-note">{note}</span>}
        </div>
      )}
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
  let done: boolean;
  try {
    done = document.execCommand("copy");
  } catch {
    done = false;
  }
  selection.removeAllRanges();
  return done;
}

/** The oak chalk ledge finishing the bottom of the chalkboard frame. */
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
    </footer>
  );
}
