// Line glyphs, one per meaning. A door's glyph says who sends its event.
import type { ReactNode } from "react";

const paths: Record<string, ReactNode> = {
  // Who sends an event.
  role: (
    <>
      <circle cx="8" cy="5.4" r="2.6" />
      <path d="M3 13.4c.5-2.6 2.5-4 5-4s4.5 1.4 5 4" />
    </>
  ),
  server: (
    <>
      <rect x="2.6" y="2.8" width="10.8" height="4.2" rx="1.3" />
      <rect x="2.6" y="9" width="10.8" height="4.2" rx="1.3" />
      <path d="M5.2 4.9h.01M5.2 11.1h.01" />
    </>
  ),
  timer: (
    <>
      <circle cx="8" cy="8.6" r="5" />
      <path d="M8 5.8v2.8l1.8 1.2M6.3 1.8h3.4" />
    </>
  ),
  link: (
    <>
      <rect x="1.8" y="5.2" width="5" height="5.6" rx="1.4" />
      <rect x="9.2" y="5.2" width="5" height="5.6" rx="1.4" />
      <path d="M6.8 8h2.4" />
    </>
  ),
  operator: <path d="M10.6 2.4a3.3 3.3 0 0 0-3.9 4.3L2.5 10.9a1.5 1.5 0 0 0 2.1 2.1l4.2-4.2a3.3 3.3 0 0 0 4.3-3.9l-2 2-1.9-.6-.6-1.9z" />,
  // What a transition does.
  lock: (
    <>
      <rect x="3.4" y="7.2" width="9.2" height="6.2" rx="1.5" />
      <path d="M5.4 7.2V5.4a2.6 2.6 0 0 1 5.2 0v1.8" />
    </>
  ),
  loop: <path d="M12.6 6.2A4.8 4.8 0 1 0 12.8 9.8M12.8 3v3.3H9.5" />,
  guard: <path d="M8 1.9 13 3.8v3.7c0 3.1-2.1 5.4-5 6.6-2.9-1.2-5-3.5-5-6.6V3.8z" />,
  effect: <path d="M9 1.8 3.8 9h3.7L7 14.2 12.2 7H8.5z" />,
  create: <path d="M8 3.2v9.6M3.2 8h9.6" />,
  send: <path d="M2.6 8h9.8M8.8 4.2 12.6 8l-3.8 3.8" />,
  // An event that asks for something before it's sent: its door opens a form.
  input: <path d="M3.2 12.8h2.4l6.8-6.8-2.4-2.4-6.8 6.8zM9 4.6l2.4 2.4" />,
  payload: <path d="M5.8 2.4c-1.7 0-1.9 1-1.9 2.2 0 1.5.1 2.7-1.5 3.4 1.6.7 1.5 1.9 1.5 3.4 0 1.2.2 2.2 1.9 2.2M10.2 2.4c1.7 0 1.9 1 1.9 2.2 0 1.5-.1 2.7 1.5 3.4-1.6.7-1.5 1.9-1.5 3.4 0 1.2-.2 2.2-1.9 2.2" />,
  // An open state kept open. Its head is filled when it's on.
  pin: <path className="mv-pin-head" d="M5.6 2.2h4.8M6.5 2.2v3.9L4 9.1h8L9.5 6.1V2.2M8 9.1v4.9" />,
  // The page's own.
  home: <path d="M2.6 7.4 8 2.8l5.4 4.6M4.2 6.4v6.4h7.6V6.4" />,
  chevron: <path d="m6 3.6 4.4 4.4L6 12.4" />,
  plus: <path d="M8 3v10M3 8h10" />,
  check: <path d="m3.4 8.4 3 3 6.2-6.6" />,
  cross: <path d="m4 4 8 8M12 4l-8 8" />,
  info: (
    <>
      <circle cx="8" cy="8" r="5.8" />
      <path d="M8 7.3v3.6M8 5h.01" />
    </>
  ),
  // Put a moved drawing back where it started.
  recentre: (
    <>
      <circle cx="8" cy="8" r="4.2" />
      <path d="M8 1.6v2.2M8 12.2v2.2M1.6 8h2.2M12.2 8h2.2" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" />
    </>
  ),
  rows: <path d="M2.8 4.2h10.4M2.8 8h10.4M2.8 11.8h10.4" />,
  settings: (
    <>
      <path d="M2.6 4.8h6.2M11.8 4.8h1.6M2.6 11.2h1.6M7.2 11.2h6.2" />
      <circle cx="10.3" cy="4.8" r="1.5" />
      <circle cx="5.7" cy="11.2" r="1.5" />
    </>
  ),
};
export type IconName = keyof typeof paths;

/** A 16px glyph. Inside an SVG, give it `x` and `y`. */
export function Icon({ name, size = 14, x, y, className, title }: { name: string; size?: number; x?: number; y?: number; className?: string; title?: string }) {
  return (
    <svg className={`mv-icon ${className ?? ""}`} x={x} y={y} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      {paths[name] ?? paths.info}
    </svg>
  );
}
