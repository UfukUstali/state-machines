// A code block with chalk notes beside it: as each part scrolls into view its lines
// light up and a chalk brace with a short handwritten note draws itself in the margin.
// On narrower screens the notes shrink to numbers, with a key under the code.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

/** One note: the code lines it's about (1-based, inclusive, counted in the source, file-name comment included), and what it says. `inline` points at a single line from just after its text. */
export type ChalkNoteSpec = { lines: [number, number]; label: string; inline?: boolean };

type Placed = { note: ChalkNoteSpec; n: number; top: number; bottom: number; left: number; codeLeft: number; codeWidth: number };

const still = () => typeof matchMedia !== "function" || matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True once the element has scrolled into view; from the first paint when motion is reduced, so nothing animates. */
function useInView<T extends Element>() {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(still);
  useEffect(() => {
    const el = ref.current;
    if (seen) return;
    if (!el || typeof IntersectionObserver !== "function") return setSeen(true);
    const io = new IntersectionObserver(([entry]) => entry.isIntersecting && (setSeen(true), io.disconnect()), { rootMargin: "0px 0px -30% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return [ref, seen] as const;
}

/** Where an inline note's words start, from the end of its line's text, and the least room they're given. */
const INLINE_WORDS = 38;
const INLINE_LEAST = 120;

function Note({ place, label, n, inline }: { place: Placed; label: string; n: number; inline?: boolean }) {
  // Watch the lit lines, not the note: they're always inside the code block, where a note may sit off screen.
  const [ref, seen] = useInView<HTMLDivElement>();
  const h = Math.max(14, place.bottom - place.top);
  const mid = h / 2;
  const d = inline
    ? `M32 ${mid} C 22 ${mid + 2}, 12 ${mid - 1}, 4 ${mid} M10 ${mid - 5} L4 ${mid} L10 ${mid + 5}`
    : h < 30
      ? `M0 2 Q 7 2, 7 ${mid} Q 7 ${h - 2}, 0 ${h - 2}`
      : `M0 1 Q 8 1, 8 8 L 8 ${mid - 6} Q 8 ${mid}, 15 ${mid} Q 8 ${mid}, 8 ${mid + 6} L 8 ${h - 8} Q 8 ${h - 1}, 0 ${h - 1}`;
  return (
    <>
      <div
        ref={ref}
        className={`chalk-lines ${inline ? "inline" : ""} ${seen ? "in" : ""}`}
        style={{ top: place.top - 1, height: h + 2, left: place.codeLeft, width: place.codeWidth }}
        aria-hidden="true"
      />
      <div className={`chalk-brace ${inline ? "inline" : ""} ${seen ? "in" : ""}`} style={{ top: place.top, height: h, left: place.left }} aria-hidden="true">
        <svg width={inline ? 34 : 18} height={h}>
          <g filter="url(#chalk)">
            <path pathLength={1} d={d} />
          </g>
        </svg>
        {/* A note from the end of a line keeps its words inside the code block, on two lines if it must, clear of the braces beside it. */}
        <span className="chalk-brace-label" style={{ top: mid, ...(inline ? { maxWidth: Math.max(INLINE_LEAST, place.codeLeft + place.codeWidth - place.left - INLINE_WORDS - 10) } : {}) }}>
          <b>{n}</b> <span>{label}</span>
        </span>
      </div>
    </>
  );
}

export function ChalkNotes({ notes, children }: { notes: ChalkNoteSpec[]; children: ReactNode }) {
  const wrap = useRef<HTMLDivElement>(null);
  const [places, setPlaces] = useState<Placed[]>([]);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const measure = () => {
      const box = el.getBoundingClientRect();
      const block = el.querySelector(".code-block")?.getBoundingClientRect();
      const lines = [...el.querySelectorAll<HTMLElement>("code .line")];
      if (!block || !lines.length) return;
      // The file-name comment that opens the source is the block's header, not a line of its code.
      const headerLines = Number(el.querySelector("pre")?.dataset.fileLines ?? 0);
      setPlaces(
        notes.flatMap((note, i) => {
          const { inline } = note;
          const [a, b] = note.lines.map((n) => n - headerLines);
          if (a < 1 || b < a || b > lines.length) {
            console.warn(`ChalkNotes: "${note.label}" points at lines ${note.lines.join("-")}, but the source has ${lines.length + headerLines} lines`);
            return [];
          }
          const first = lines[a - 1].getBoundingClientRect();
          const last = lines[b - 1].getBoundingClientRect();
          const end = lines[a - 1].lastElementChild?.getBoundingClientRect().right ?? first.right;
          return {
            note,
            n: i + 1,
            top: first.top - box.top,
            bottom: last.bottom - box.top,
            left: (inline ? end : block.right) - box.left + 8,
            codeLeft: block.left - box.left,
            codeWidth: block.width,
          };
        }),
      );
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    document.fonts?.ready.then(measure);
    // A note pointing from the end of a line has to follow it when the code scrolls sideways.
    const pre = el.querySelector("pre");
    pre?.addEventListener("scroll", measure, { passive: true });
    return () => {
      ro.disconnect();
      pre?.removeEventListener("scroll", measure);
    };
  }, [JSON.stringify(notes)]);

  return (
    <div className="chalk-notes" ref={wrap}>
      {children}
      {places.map((place) => (
        <Note key={place.note.label} place={place} label={place.note.label} n={place.n} inline={place.note.inline} />
      ))}
      {/* The notes for screen readers everywhere, and on screen too when the margin's too narrow for them. */}
      <ol className="chalk-notes-key">
        {notes.map((note, i) => (
          <li key={note.label}>
            <b className="chalk-badge">{i + 1}</b> {note.label}
          </li>
        ))}
      </ol>
    </div>
  );
}
