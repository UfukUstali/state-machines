// The card behind a door or an arrow: who sends the event, the guards it
// checks (live, with the message a switched-off one refuses with), its
// effect, and what it sends or creates elsewhere. One card for both, so a
// door and the arrow it stands for say the same thing.
import type { ReactNode } from "react";
import type { Manifest, Transition, World } from "../../model/types";
import { isLinkEvent, manifest, senderOf, stateOf } from "../../model/world";
import { center, type Geo, type PlacedDoor, type Rect } from "./geo";
import { Glyph } from "./map";
import { formatSpan, linkSources, type SB, type SenderKind } from "./sandbox";

function kindOf(world: World, m: Manifest, t: Transition): SenderKind {
  const by = senderOf(m, t.event, t.from);
  if (by === "timer") return "timer";
  if (by === "server") return "server";
  return isLinkEvent(world, m, t.event) ? "link" : "person";
}

function senderText(world: World, m: Manifest, t: Transition): string {
  const by = senderOf(m, t.event, t.from);
  if (by === "timer") {
    const timer = stateOf(m, t.from)?.timers.find((x) => x.event === t.event);
    return timer?.after !== undefined ? `after ${formatSpan(timer.after)}` : timer?.at ? `at ${timer.at}` : "timer";
  }
  return by;
}

function Block({ t, m, sb, head }: { t: Transition; m: Manifest; sb: SB; head: boolean }) {
  const kind = kindOf(sb.world, m, t);
  return (
    <div className="sd-tr">
      {head && (
        <div className="sd-tr-head">
          <svg width="14" height="14" viewBox="-7 -7 14 14">
            <Glyph kind={kind} p={0.7} color={kind === "timer" ? "#6b5bd6" : "#8b857d"} />
          </svg>
          <span className="sd-tr-ev">{t.event}</span>
          <span className={`sd-tr-by ${kind}`}>{senderText(sb.world, m, t)}</span>
        </div>
      )}
      {t.order && t.order.of > 1 && (
        <div className="sd-tr-row">
          <span className="sd-tr-ic">#</span>
          <span>
            tried {t.order.index + 1} of {t.order.of}
          </span>
        </div>
      )}
      {t.guards.map((g) => {
        const off = sb.off.includes(`${m.name}.${g}`);
        return (
          <div key={g} className="sd-tr-row">
            <span className={`sd-tr-dot ${off ? "off" : ""}`} />
            <span>
              <code>{g}</code>
              {off && <span className="sd-tr-msg"> {m.guards[g]}</span>}
            </span>
          </div>
        );
      })}
      {t.effect && (
        <div className="sd-tr-row">
          <span className="sd-tr-ic">ƒ</span>
          <code>{t.effect}</code>
        </div>
      )}
      {t.sends.map((s, j) => (
        <div key={`s${j}`} className="sd-tr-row">
          <span className="sd-tr-ic">↗</span>
          <span>
            <code>{s.event}</code> to {s.machine}
          </span>
        </div>
      ))}
      {t.creates.map((c, j) => (
        <div key={`c${j}`} className="sd-tr-row">
          <span className="sd-tr-ic">+</span>
          <span>
            new {c.machine}, born by <code>{c.event}</code>
          </span>
        </div>
      ))}
    </div>
  );
}

type Place = { left: number; top: number; cls: string };

/** Beside its anchor, on the side away from `from`, kept inside the canvas. */
function place(geo: Geo, r: Rect, from: { x: number; y: number }, w = 280, h = 120): Place {
  const c = center(r);
  const dx = c.x - from.x, dy = c.y - from.y;
  const vertical = Math.abs(dy) > Math.abs(dx) * 0.45;
  if (vertical) {
    const above = dy < 0 ? c.y - r.h / 2 - h - 10 > 4 : c.y + r.h / 2 + h + 10 > geo.H - 76;
    return { left: Math.max(w / 2 + 6, Math.min(geo.W - w / 2 - 6, c.x)), top: above ? r.y - 8 : r.y + r.h + 8, cls: above ? "above" : "below" };
  }
  const right = dx >= 0 ? r.x + r.w + w + 12 < geo.W : r.x - w - 12 < 0;
  return { left: right ? r.x + r.w + 10 : r.x - 10, top: Math.max(h / 2 + 6, Math.min(geo.H - 80 - h / 2, c.y)), cls: right ? "right" : "left" };
}

/**
 * A door's card hangs off to the side its arrow doesn't go: beside a door
 * above or below the token, above a door to its left or right. So the way
 * the door leads stays in view.
 */
function besideDoor(geo: Geo, door: PlacedDoor, from: { x: number; y: number }, h: number): Place {
  // The way the door leads: toward its state, else straight out from the token.
  const to = door.dest ?? door;
  const ax = to.x - (door.dest ? door.x : from.x), ay = to.y - (door.dest ? door.y : from.y);
  const w = 280;
  if (Math.abs(ay) >= Math.abs(ax)) {
    const roomL = door.x - door.w / 2 - w - 12 > 0, roomR = door.x + door.w / 2 + w + 12 < geo.W;
    const away = door.x >= from.x;
    const right = away ? roomR || !roomL : !roomL && roomR;
    const top = Math.max(h / 2 + 6, Math.min(geo.H - 80 - h / 2, door.y));
    return right ? { left: door.x + door.w / 2 + 8, top, cls: "right" } : { left: door.x - door.w / 2 - 8, top, cls: "left" };
  }
  const above = ay > 0 ? door.y - 13 - h - 10 > 4 : !(door.y + 13 + h + 10 < geo.H - 76);
  return { left: Math.max(w / 2 + 6, Math.min(geo.W - w / 2 - 6, door.x)), top: above ? door.y - 21 : door.y + 21, cls: above ? "above" : "below" };
}

export function DoorCard({ geo, sb, door, from }: { geo: Geo; sb: SB; door: PlacedDoor; from: { x: number; y: number } }) {
  const m = manifest(sb.world, door.machine);
  let why: ReactNode = null;
  if (door.tone === "timer") {
    const left = door.dueAt !== undefined ? door.dueAt - sb.world.now : undefined;
    why = <div className="sd-why timer">{left !== undefined && left > 0 ? `Opens on its own in ${formatSpan(left)}. Pull time to get there.` : "Opens on its own."}</div>;
  } else if (door.tone === "sender") {
    const src = [...new Set(linkSources(sb.world.scenario, door.machine, door.event).filter((x) => x.machine === door.by).map((x) => x.event))].map((event) => ({ event }));
    why = (
      <div className="sd-why sender">
        Opens when {door.by} takes {src.length ? src.map((s, i) => <code key={i}>{(i ? " or " : "") + s.event}</code>) : "a step"}.
      </div>
    );
  } else if (door.tone !== "ok" && door.reason) why = <div className="sd-why no">{door.reason}</div>;
  const t = door.transition;
  const p = besideDoor(geo, door, from, 40 + 19 * (t.guards.length + (t.effect ? 1 : 0) + t.sends.length + t.creates.length) + (why ? 40 : 0));
  return (
    <div className={`sd-card ${p.cls}`} style={{ left: p.left, top: p.top }}>
      <Block t={door.transition} m={m} sb={sb} head />
      {why}
    </div>
  );
}

export function EdgeCard({ geo, sb, machine, ts, anchor, from }: { geo: Geo; sb: SB; machine: string; ts: Transition[]; anchor: Rect; from: { x: number; y: number } }) {
  const m = manifest(sb.world, machine);
  const p = place(geo, anchor, from, 280, 60 + ts.length * 60);
  return (
    <div className={`sd-card ${p.cls}`} style={{ left: p.left, top: p.top }}>
      {ts.map((t, i) => (
        <Block key={i} t={t} m={m} sb={sb} head />
      ))}
    </div>
  );
}
