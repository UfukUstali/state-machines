// Small shared pieces: the ⓘ popover, the send confirm, a timer ring.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Option, World } from "../../model/types";
import { manifest, stateOf } from "../../model/world";
import { human, lower, shortAgo } from "./lib";

export function Info({ children, align = "left" }: { children: ReactNode; align?: "left" | "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("pointerdown", close);
    return () => removeEventListener("pointerdown", close);
  }, [open]);
  return (
    <span className="eb-info" ref={ref}>
      <button className={open ? "on" : ""} onClick={() => setOpen(!open)} aria-label="More about this">
        i
      </button>
      {open && <span className={`eb-info-pop ${align}`}>{children}</span>}
    </span>
  );
}

/**
 * A timer: a small clock face whose wedge fills as the due time nears, so
 * it reads as time passing rather than as a loading spinner. Amber only when
 * it's nearly or already due.
 */
export function TimerGlyph({ progress, r = 6, overdue }: { progress: number; r?: number; overdue?: boolean }) {
  const hot = overdue || progress > 0.85;
  const p = Math.max(0.04, Math.min(1, progress));
  const a = p * 2 * Math.PI;
  const x = r * Math.sin(a);
  const y = -r * Math.cos(a);
  const wedge = p >= 0.999 ? undefined : `M0 0 L0 ${-r} A${r} ${r} 0 ${a > Math.PI ? 1 : 0} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z`;
  return (
    <g>
      <circle r={r + 0.6} fill="#fff" stroke={hot ? "#c27c12" : "#b4aea2"} strokeWidth={1.2} />
      {wedge ? <path d={wedge} fill={hot ? "#c27c12" : "#a49e92"} /> : <circle r={r} fill={hot ? "#c27c12" : "#a49e92"} />}
    </g>
  );
}

export function MiniRing({ progress, overdue, size = 13 }: { progress: number; overdue?: boolean; size?: number }) {
  return (
    <svg className="eb-mini-ring" width={size} height={size} viewBox={`${-size / 2} ${-size / 2} ${size} ${size}`}>
      <TimerGlyph progress={progress} overdue={overdue} r={size / 2 - 1.6} />
    </svg>
  );
}

/**
 * Names the event a drop or a click would send, with its payload fields as
 * inputs, before anything is sent: on a real deployment this writes to
 * production data. When more than one event lands in the same place, pick.
 */
export function Confirm({ option, options, rowName, world, onCancel, onSend }: { option?: Option; options?: Option[]; rowName: string; world: World; onCancel: () => void; onSend: (payload: Record<string, string | number>, option: Option) => void }) {
  const list = options ?? (option ? [option] : []);
  const [pick, setPick] = useState(0);
  const [payload, setPayload] = useState<Record<string, string>>({});
  const o = list[pick];
  const sendRef = useRef<HTMLButtonElement>(null);
  useEffect(() => sendRef.current?.focus(), [pick]);
  if (!o) return null;
  const fields = o.fields.map((f) => f.replace(/\?$/, ""));
  // Time fields (resumeAt, publishAt) get a date picker and go as a timestamp,
  // so the timers they drive land when you said.
  const isTime = (f: string) => /At$/.test(f);
  const out = () => Object.fromEntries(Object.entries(payload).filter(([, v]) => v.trim()).map(([k, v]) => [k, isTime(k) ? Date.parse(v + "Z") : v]));
  return (
    <div
      className="eb-confirm"
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
      }}
    >
      {/* An icon to back out: an event can itself be called "Cancel". */}
      <button className="eb-icon eb-confirm-x" onClick={onCancel} aria-label="Don't send" title="Don't send">
        <svg width="12" height="12" viewBox="0 0 14 14">
          <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      {list.length > 1 ? (
        <div className="eb-confirm-pick">
          {list.map((x, i) => (
            <button key={x.machine + x.event} className={i === pick ? "on" : ""} onClick={() => setPick(i)}>
              {human(x.event)}
            </button>
          ))}
        </div>
      ) : (
        <div className="eb-confirm-title">{human(o.event)}</div>
      )}
      <div className="eb-confirm-line">
        {rowName} {o.to ? <>→ <b>{lower(o.to)}</b></> : "stays put"}
        {o.by === "timer" && o.dueAt && <span className="eb-muted"> · the timer would in {shortAgo(o.dueAt - world.now)}</span>}
      </div>
      {o.to && stateOf(manifest(world, o.machine), o.to)?.final && <div className="eb-muted small">Final: nothing can move it after this.</div>}
      {fields.map((f) => (
        <label key={f} className="eb-field">
          <span>{lower(f)}</span>
          <input type={isTime(f) ? "datetime-local" : "text"} value={payload[f] ?? ""} onChange={(e) => setPayload({ ...payload, [f]: e.target.value })} onKeyDown={(e) => e.key === "Enter" && onSend(out(), o)} />
        </label>
      ))}
      <div className="eb-confirm-actions">
        <span className="eb-muted small">
          as <b>{o.by}</b>
        </span>
        <button className="eb-btn primary" ref={sendRef} onClick={() => onSend(out(), o)}>
          Send
        </button>
      </div>
    </div>
  );
}
