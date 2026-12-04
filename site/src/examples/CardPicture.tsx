// A machine drawn small on an example's card, by the same Diagram as every other figure, at its own size and then
// scaled to fit the card. It's only a picture (the card is the link): hidden from screen readers, out of the tab
// order and the pointer's way, and drawn only once the card comes near the screen.
import { Diagram } from "@viewer/Diagram";
import { WithSettings } from "@viewer/settings";
import type { Manifest } from "@viewer/types";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** The width the drawing is laid out at before it's scaled: wide enough for every example's machine. */
const LAID_OUT = 960;
/** The room kept round the machine inside the card's picture. */
const PAD = 14;

export function CardPicture({ manifest, all }: { manifest: Manifest; all: Manifest[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  // Where the drawing sits: scaled about its top left, then moved so the machine is in the middle of the card.
  const [place, setPlace] = useState<{ scale: number; x: number; y: number } | null>(null);
  const placed = useRef(1);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver !== "function") return setNear(true);
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && (setNear(true), io.disconnect()), { rootMargin: "300px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Fitted to the card's picture from the machine's own size, as either changes.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el || !near) return;
    const fit = () => {
      const drawing = el.firstElementChild;
      const map = el.querySelector(".mv-map");
      if (!drawing || !map) return;
      const [at, of, k] = [map.getBoundingClientRect(), drawing.getBoundingClientRect(), placed.current];
      const [w, h, left, top] = [at.width / k, at.height / k, (at.left - of.left) / k, (at.top - of.top) / k];
      if (!w || !h) return;
      const scale = Math.min((el.clientWidth - PAD * 2) / w, (el.clientHeight - PAD * 2) / h, 1);
      placed.current = scale;
      setPlace({ scale, x: (el.clientWidth - w * scale) / 2 - left * scale, y: (el.clientHeight - h * scale) / 2 - top * scale });
    };
    fit();
    // The card, and the drawing's box, which grows as the Diagram lays the machine out.
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [near]);

  return (
    <div ref={box} className="example-pic" aria-hidden="true" inert>
      {near && (
        <div
          className="example-pic-drawing"
          style={{ width: LAID_OUT, transform: place ? `translate(${place.x}px, ${place.y}px) scale(${place.scale})` : undefined, visibility: place ? undefined : "hidden" }}
        >
          <WithSettings defaults={{ theme: "dark", direction: "horizontal" }} persist={false}>
            <Diagram manifest={manifest} all={all} maxGrow={1} room={LAID_OUT} />
          </WithSettings>
        </div>
      )}
    </div>
  );
}
