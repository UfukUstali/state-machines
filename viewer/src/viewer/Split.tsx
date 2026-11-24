import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { SIDE, useSettings } from "./settings";

/**
 * The page's two parts: the drawing, and the panel beside it (a type's rows, a row's fields and history).
 * The divider between them drags, nudges with the arrow keys when focused, and goes back to the default
 * width on a double-click. One width for both pages, kept with the settings; while dragging it's only
 * this page's, and saved when the drag ends.
 */
export function Split({ main, side }: { main: ReactNode; side: ReactNode }) {
  const { settings, set } = useSettings();
  const [live, setLive] = useState<number | null>(null);
  const drag = useRef<{ x: number; width: number } | null>(null);
  const width = live ?? settings.side;
  // The side panel is no taller than the drawing's column, or than the room the window has under the page's top
  // where that's more; the divider no taller than the column. Sized to the window alone, under an app's own header
  // they'd outgrow a drawing that fits and make the page scroll.
  const page = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const at = page.current;
    const main = column.current;
    if (!at || !main) return;
    const measure = () => {
      const style = getComputedStyle(at);
      const room = innerHeight - (at.getBoundingClientRect().top + scrollY) - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      at.style.setProperty("--mv-cap", `${Math.max(main.offsetHeight, Math.floor(room))}px`);
      at.style.setProperty("--mv-main-h", `${main.offsetHeight}px`);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(main);
    addEventListener("resize", measure);
    return () => {
      watch.disconnect();
      removeEventListener("resize", measure);
    };
  }, []);
  // Never so wide the drawing gets less than half the page.
  const clamp = (value: number) => Math.round(Math.max(SIDE.min, Math.min(SIDE.max, window.innerWidth * 0.5, value)));
  return (
    <div ref={page} className="mv-page split" style={{ "--side": `${width}px` } as CSSProperties}>
      <div ref={column} className="mv-main">
        {main}
      </div>
      <div
        className={`mv-divider ${live !== null ? "on" : ""}`}
        role="separator"
        aria-orientation="vertical"
        aria-label="Side panel width"
        aria-valuenow={width}
        aria-valuemin={SIDE.min}
        aria-valuemax={SIDE.max}
        tabIndex={0}
        title="Drag to resize. Double-click to reset."
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { x: event.clientX, width };
          setLive(width);
        }}
        onPointerMove={(event) => drag.current && setLive(clamp(drag.current.width + drag.current.x - event.clientX))}
        onPointerUp={() => {
          if (drag.current && live !== null) set("side", live);
          drag.current = null;
          setLive(null);
        }}
        onPointerCancel={() => {
          drag.current = null;
          setLive(null);
        }}
        onDoubleClick={() => set("side", undefined)}
        onKeyDown={(event) => {
          const step = event.shiftKey ? SIDE.step * 4 : SIDE.step;
          const by = event.key === "ArrowLeft" ? step : event.key === "ArrowRight" ? -step : 0;
          if (by) {
            event.preventDefault();
            set("side", clamp(width + by));
          } else if (event.key === "Home" || event.key === "End") {
            event.preventDefault();
            set("side", clamp(event.key === "Home" ? SIDE.max : SIDE.min));
          }
        }}
      />
      {side}
    </div>
  );
}
