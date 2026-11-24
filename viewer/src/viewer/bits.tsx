// Small shared pieces: the clock, a countdown ring, a spinner, and the ⓘ that
// holds every explanation so the page itself stays quiet.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Icon } from "./icons";
import type { Timer } from "./types";
import { fullTime, span } from "./words";

// One clock for the page: every countdown and "3m" reads it, so they tick together.
const listeners = new Set<() => void>();
let now = Date.now();
let ticking: ReturnType<typeof setInterval> | undefined;
function subscribe(listener: () => void) {
  listeners.add(listener);
  ticking ??= setInterval(() => {
    now = Date.now();
    for (const each of listeners) each();
  }, 250);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && ticking) {
      clearInterval(ticking);
      ticking = undefined;
    }
  };
}
/** The time, a few times a second. */
export const useNow = () => useSyncExternalStore(subscribe, () => now);

/** How much of a timer is left, 0 to 1: of its `after`, or of the time since its state was entered. */
export function timerLeft(timer: Timer, now: number, total?: number, since?: number) {
  const whole = total ?? (since !== undefined ? timer.dueAt - since : undefined);
  return whole && whole > 0 ? Math.max(0, Math.min(1, (timer.dueAt - now) / whole)) : timer.dueAt > now ? 1 : 0;
}

/** A ring that empties as a timer runs down. Inside an SVG, at (cx, cy). */
export function Ring({ cx, cy, r = 5.5, left }: { cx: number; cy: number; r?: number; left: number }) {
  const around = 2 * Math.PI * r;
  return (
    <g className="mv-ring" transform={`rotate(-90 ${cx} ${cy})`}>
      <circle className="mv-ring-track" cx={cx} cy={cy} r={r} />
      <circle className="mv-ring-left" cx={cx} cy={cy} r={r} strokeDasharray={`${around * left} ${around}`} />
    </g>
  );
}

/** A timer in a list: its ring, and what's left. */
export function Countdown({ timer, total, since }: { timer: Timer; total?: number; since?: number }) {
  const time = useNow();
  const left = timer.dueAt - time;
  return (
    <span className="mv-countdown" title={fullTime(timer.dueAt)}>
      <svg width="14" height="14" viewBox="0 0 14 14">
        <Ring cx={7} cy={7} left={timerLeft(timer, time, total, since)} />
      </svg>
      {left > 0 ? span(left) : "due"}
    </span>
  );
}

export const Spinner = ({ size = 14 }: { size?: number }) => (
  <svg className="mv-spin" width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
    <path d="M8 2.2a5.8 5.8 0 1 1-5.8 5.8" />
  </svg>
);

/** Closes a popover on a click outside it, or Escape. */
export function useDismiss(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (event: PointerEvent) => !ref.current?.contains(event.target as Node) && close();
    const key = (event: KeyboardEvent) => event.key === "Escape" && close();
    document.addEventListener("pointerdown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down);
      document.removeEventListener("keydown", key);
    };
  }, [open, close]);
  return ref;
}

/** The ⓘ: a small button that opens what there is to say about the thing beside it. */
export function Info({ children, side = "left" }: { children: ReactNode; side?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  return (
    <span className="mv-info" ref={ref}>
      <button className={`mv-iconbtn ${open ? "on" : ""}`} aria-label="About this" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="info" size={15} />
      </button>
      {open && <div className={`mv-pop mv-info-pop ${side}`}>{children}</div>}
    </span>
  );
}

/**
 * How much of the window is left below a box's top, as the window resizes: the height a
 * drawing can grow into before the page has to scroll. Never less than `min`.
 *
 * Less what closes the box off below it: the bottom padding, border and margin of each box it ends
 * (its panel's, the page's). A fixed 40 px guess was 25 px short of the viewer's own page, so a
 * drawing that fit the window still scrolled it (Mike, 23 Nov). Content after it doesn't count: the
 * drawing fills the window, and what follows is scrolled to.
 */
export function useRoomBelow(ref: { current: HTMLElement | null }, min = 360) {
  const [room, setRoom] = useState(min);
  useLayoutEffect(() => {
    const measure = () => {
      const el = ref.current;
      if (!el) return;
      let below = 0;
      walk: for (let child: HTMLElement = el, box = el.parentElement; box && box !== document.documentElement; child = box, box = box.parentElement) {
        // Anything after it in its box has to sit beside it (a split page's side panel), not under it.
        const bottom = child.getBoundingClientRect().bottom;
        for (let next = child.nextElementSibling; next; next = next.nextElementSibling)
          if (getComputedStyle(next).display !== "none" && next.getBoundingClientRect().top >= bottom - 1) break walk;
        const style = getComputedStyle(box);
        below += parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth) + parseFloat(style.marginBottom);
      }
      setRoom(Math.max(min, Math.floor(window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - below)));
    };
    measure();
    addEventListener("resize", measure);
    return () => removeEventListener("resize", measure);
  }, [ref, min]);
  return room;
}

/**
 * A box's width as the page gives it with a scroll bar showing, whether one is or not: what a drawing is sized
 * for, so a scroll bar coming or going doesn't resize it. With scroll bars always shown, a state opened by hover
 * made the page scroll, the bar narrowed the box, the drawing shrank, the page fit, the bar went, and round it
 * went every frame (Mike, 23 Nov). The bar's width is measured (a hidden box that always scrolls: 0 for overlay
 * scroll bars, wider at a lower zoom), and so is the page's own bar, if it has one. A box in a pane that scrolls
 * itself isn't covered: its bar narrows the box as it comes.
 */
export function useWidthBesideScrollbar<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, bar: 0 });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A plain scroll bar's width, from a box that always scrolls: put in, read and taken out at once, fixed so it
    // adds nothing to the page's scrolling (at -9999px it scrolled a right-to-left page sideways). Again on
    // resize, which zoom fires too. A page bar wider than that (styled on the page) is learned when it shows.
    let bar = 0;
    const plain = () => {
      const probe = document.createElement("div");
      probe.style.cssText = "position:fixed;top:0;left:0;width:100px;height:100px;overflow:scroll;visibility:hidden;pointer-events:none;border:0;padding:0";
      document.body.appendChild(probe);
      bar = probe.offsetWidth - probe.clientWidth;
      probe.remove();
    };
    const measure = () => {
      const showing = Math.max(0, window.innerWidth - document.documentElement.clientWidth);
      bar = Math.max(bar, showing);
      setSize((now) => {
        const next = { width: Math.max(0, el.clientWidth + showing - bar), bar };
        return now.width === next.width && now.bar === next.bar ? now : next;
      });
    };
    plain();
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    const resized = () => (plain(), measure());
    addEventListener("resize", resized);
    return () => {
      watch.disconnect();
      removeEventListener("resize", resized);
    };
  }, []);
  return [ref, size.width, size.bar] as const;
}

/** A box's width, as it changes. */
export function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setWidth(el.clientWidth);
    const watch = new ResizeObserver(() => setWidth(el.clientWidth));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width] as const;
}
