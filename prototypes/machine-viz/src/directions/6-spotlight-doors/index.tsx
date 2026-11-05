// Direction 6, Spotlight + Doors: the machine you always see, the moves you
// can make now. Each machine keeps its whole ELK layout, drawn faint (5a's
// spotlight), so you learn its shape; full strength goes only to the token's
// state. Its next moves open as doors around it (5c), one per event, each
// placed toward the state it leads to, with a glyph for who sends it. The
// arrows behind the doors stay faint and nameless: an event's name appears
// once, on its door. Drag the token through a door, or onto a state.
// Hover a state for its arrows in and out and the doors that lead there;
// hover a door or an arrow for its card. Hold ⌥ to see everything.
// Built on 4-sandbox's rules: guards as switches, the time lever, the tape.
import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as RMouseEvent, type PointerEvent as RPointerEvent, type ReactNode } from "react";
import { DraggableRenderer, type DragStatus } from "dragology";
import type { Row, Scenario, World } from "../../model/types";
import { entityType, machinesOn, manifest, stateOf } from "../../model/world";
import { DoorCard, EdgeCard } from "./card";
import { DOOR_H, arrange, edgePts, nodeRect, placeTokens, placedDoors, toScreen, type Geo, type PlacedDoor, type Rect } from "./geo";
import { labelWidth, layoutMachine, type Dir, type MachineLayout } from "./layout";
import { computeLooks, focalRow, playedRoute, transitionsOf, type Hover, type Looks, type Played } from "./looks";
import { Glyph, SpotMap, doorId, type DoorSet, type Notice, type Route, type RouteStep, type Trail } from "./map";
import {
  birth, defaultBirthEvent, findPath, focusTables, formatSpan, guardsOf, norm, relatedTables, tokenId,
  type Last, type Line, type PathStep, type SB, type SenderKind, type Tone,
} from "./sandbox";
import { makeScene, viewOf } from "./scene";
import "./style.css";

type Entry = { id: number; last: Last | { kind: "guard"; key: string; off: boolean }; snap: SB };
type Book = { sb: SB; entries: Entry[]; head: number };

let entryIds = 0;
const snap = (sb: SB): SB => ({ ...sb, pose: undefined, hint: undefined, last: undefined, zones: undefined, scrub: 0 });

function fresh(scenario: Scenario, focus: string): Book {
  const now = Date.UTC(2026, 10, 4, 9, 0, 0);
  const world: World = { scenario, now, rows: {} };
  // Rows of this table belong to one parent (a kid, a customer, a class), so siblings can see each other.
  const parentTable = entityType(scenario, focus)?.parent;
  if (parentTable) {
    const type = entityType(scenario, parentTable);
    const row: Row = { _id: `${parentTable}-p`, table: parentTable, name: type?.names[0] ?? parentTable, createdAt: now, states: {}, timers: {}, history: [], failingGuards: [] };
    world.rows[row._id] = row;
  }
  let sb: SB = { world, off: [], focus, nextId: 1, scrub: 0, t0: now };
  const ev = defaultBirthEvent(world, focus);
  const entries: Entry[] = [];
  if (ev) {
    const res = birth(sb, ev);
    if (res.ok) {
      sb = { ...sb, world: res.world, nextId: 2, sel: tokenId(res.rowId, machinesOn(world, focus)[0].name) };
      entries.push({ id: ++entryIds, last: { kind: "step", lines: res.lines }, snap: sb });
    }
  }
  return { sb, entries, head: entries.length - 1 };
}

function splitToken(world: World, tid: string): [string, string] {
  for (const r of Object.values(world.rows)) for (const m of Object.keys(r.states)) if (tokenId(r._id, m) === tid) return [r._id, m];
  return ["", ""];
}

const isFinal = (world: World, rowId: string, machine: string) => {
  const k = world.rows[rowId]?.states[machine]?.kind;
  return !k || !!stateOf(manifest(world, machine), k)?.final;
};

/** After a step, keep the selected token unless it's done; then pick a moved token that isn't. */
function nextSel(world: World, sel: string | undefined, lines: Line[]): string | undefined {
  if (sel) {
    const [r, m] = splitToken(world, sel);
    if (r && !isFinal(world, r, m)) return sel;
  }
  const live = lines.find((l) => !isFinal(world, l.rowId, l.machine));
  return live ? tokenId(live.rowId, live.machine) : sel;
}

function senderKind(scenario: Scenario, by: string): SenderKind {
  if (by === "timer") return "timer";
  if (by === "server") return "server";
  return scenario.manifests.some((m) => m.name === by) ? "link" : "person";
}

const pathCache = new WeakMap<World, Map<string, PathStep[] | undefined>>();
/** findPath, remembered per world, since hovering asks the same question many times. */
function cachedPath(sb: SB, rowId: string, machine: string, kind: string): PathStep[] | undefined {
  let m = pathCache.get(sb.world);
  if (!m) pathCache.set(sb.world, (m = new Map()));
  const key = `${rowId}:${machine}:${kind}:${sb.off.join(",")}`;
  if (!m.has(key)) m.set(key, findPath(sb, rowId, machine, kind));
  return m.get(key);
}

/** The way from the token the spotlight follows on `machine` to `kind`: as doors, and as arrows on the map. */
function routeTo(sb: SB, geo: Geo, machine: string, kind: string): { route: Route; played: Played } | undefined {
  const row = focalRow(sb.world, sb.sel, machine);
  if (!row) return;
  if (row.states[machine]?.kind === kind) return { route: { machine, kind, steps: [] }, played: playedRoute(geo, []) };
  const path = cachedPath(sb, row._id, machine, kind);
  const steps: RouteStep[] = [];
  for (const st of path ?? []) {
    const l = st.last.kind === "step" || st.last.kind === "time" ? st.last.lines[0] : undefined;
    if (!l) continue;
    steps.push({ machine: l.machine, event: l.event, by: l.by, kind: st.last.kind === "time" ? "timer" : senderKind(sb.world.scenario, l.by), tokenId: tokenId(l.rowId, l.machine) });
  }
  return { route: { machine, kind, steps: path ? steps : null }, played: playedRoute(geo, path ?? []) };
}

function segDist(px: number, py: number, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - a.x) * dx + (py - a.y) * dy) / len2));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

/** Where an arrow's card hangs: its label, or the middle of its line. */
function edgeAnchor(geo: Geo, machine: string, edge: string): Rect | undefined {
  const p = geo.panels.find((q) => q.machine === machine);
  const e = p?.layout.edges.find((x) => x.id === edge);
  if (!p || !e) return;
  if (e.label) {
    const w = labelWidth(e.events.join(" · "));
    const c = toScreen(geo, p, { x: e.label.x + e.label.w / 2, y: e.label.y + e.label.h / 2 });
    return { x: c.x - w / 2, y: c.y - 8, w, h: 16 };
  }
  const pts = edgePts(geo, p, e);
  const mid = pts[Math.floor(pts.length / 2)];
  return { x: mid.x - 6, y: mid.y - 6, w: 12, h: 12 };
}

/** What's under the pointer: a door, a state, an arrow (or its label), or nothing. */
function hitTest(geo: Geo, looks: Looks, doors: PlacedDoor[], x: number, y: number): Hover | undefined {
  for (const d of doors) if (Math.abs(x - d.x) <= d.w / 2 + 2 && Math.abs(y - d.y) <= DOOR_H / 2 + 2) return { type: "door", id: doorId(d) };
  for (const p of geo.panels) {
    const look = looks[p.machine];
    if (!look) continue;
    for (const n of Object.values(p.layout.nodes)) {
      if (n.start || (look.nodes[n.kind]?.o ?? 0) < 0.12) continue;
      const r = nodeRect(geo, p, n.kind)!;
      if (x >= r.x - 3 && x <= r.x + r.w + 3 && y >= r.y - 3 && y <= r.y + r.h + 3) return { type: "state", machine: p.machine, kind: n.kind };
    }
  }
  let best: { h: Hover; d: number } | undefined;
  for (const p of geo.panels) {
    const look = looks[p.machine];
    if (!look) continue;
    for (const e of p.layout.edges) {
      const l = look.edges[e.id];
      if (!l || l.o < 0.05) continue;
      if (e.label && l.label) {
        const a = edgeAnchor(geo, p.machine, e.id)!;
        if (x >= a.x - 3 && x <= a.x + a.w + 3 && y >= a.y - 3 && y <= a.y + a.h + 3) return { type: "edge", machine: p.machine, edge: e.id };
      }
      const pts = edgePts(geo, p, e);
      for (let i = 1; i < pts.length; i++) {
        const dd = segDist(x, y, pts[i - 1], pts[i]);
        if (dd < 5 && (!best || dd < best.d)) best = { h: { type: "edge", machine: p.machine, edge: e.id }, d: dd };
      }
    }
  }
  return best?.h;
}

export default function SpotlightDoors({ scenario }: { scenario: Scenario }) {
  const tables = useMemo(() => focusTables(scenario), [scenario]);
  const [focus, setFocus] = useState(tables[0]);
  const books = useRef(new Map<string, Book>());
  const [book, setBook] = useState<Book>(() => fresh(scenario, tables[0]));
  const bookRef = useRef(book);
  bookRef.current = book;
  const sb = book.sb;

  const [layouts, setLayouts] = useState<Record<string, Record<Dir, MachineLayout>>>({});
  useEffect(() => {
    let live = true;
    Promise.all(scenario.manifests.map(async (m) => [m.name, { RIGHT: await layoutMachine(m, scenario.id, "RIGHT"), DOWN: await layoutMachine(m, scenario.id, "DOWN") }] as const)).then(
      (ls) => live && setLayouts(Object.fromEntries(ls)),
    );
    return () => {
      live = false;
    };
  }, [scenario]);

  const canvas = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 1000, h: 700 });
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setSize({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const related = useMemo(() => relatedTables(scenario, focus), [scenario, focus]);
  const ready = related.every((t) => machinesOn(scenario, t).every((m) => layouts[m.name]));
  const geo = useMemo(() => (ready && size.w > 300 && size.h > 200 ? arrange(related, layouts, scenario, size.w, size.h) : undefined), [ready, related, layouts, scenario, size.w, size.h]);

  // ---------- the tape ----------
  const [trail, setTrail] = useState<Trail | undefined>();
  const trailTimer = useRef<number | undefined>(undefined);
  const bloomDelay = useRef(0);
  const commit = useCallback((next: SB, last: Entry["last"]) => {
    const id = ++entryIds;
    setBook((b) => {
      const entries = [...b.entries.slice(0, b.head + 1), { id, last, snap: snap(next) }];
      return { sb: snap(next), entries, head: entries.length - 1 };
    });
    if (last.kind === "step" || last.kind === "time") {
      setTrail({ id, last });
      clearTimeout(trailTimer.current);
      trailTimer.current = window.setTimeout(() => setTrail(undefined), 1800);
    }
  }, []);
  const goTo = useCallback((i: number) => {
    bloomDelay.current = 0;
    setBook((b) => (i < 0 || i >= b.entries.length ? b : { ...b, head: i, sb: { ...b.entries[i].snap } }));
  }, []);

  // ---------- refusals linger by the token ----------
  const [notice, setNotice] = useState<(Notice & { guard?: string }) | undefined>();
  const noticeTimer = useRef<number | undefined>(undefined);
  const showNotice = useCallback(
    (tid: string, text: string, tone: Tone, guard?: string, event?: string) => {
      if (!geo) return;
      const at = placeTokens({ ...bookRef.current.sb, pose: undefined }, bookRef.current.sb.world, geo).get(tid);
      if (!at) return;
      const n = { id: Date.now(), text, tone, x: at.x, y: at.y, guard, door: event && `${tid}|${event}` };
      setNotice(n);
      clearTimeout(noticeTimer.current);
      noticeTimer.current = window.setTimeout(() => setNotice((o) => (o === n ? undefined : o)), 3600);
    },
    [geo],
  );

  // ---------- dragging ----------
  const [live, setLive] = useState<SB | undefined>();
  // Dragology can report a preview once more after the drop; only listen while a drag is on.
  const dragOn = useRef(false);
  // A press and release on a token without moving selects it. (An onClick on
  // the token is unreliable: Dragology can redraw it between down and up.)
  const press = useRef<{ tid?: string; x: number; y: number } | undefined>(undefined);
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const g = (e.target as Element | null)?.closest?.('.sd-drag g[id^="tk-"]');
      press.current = { tid: g?.id, x: e.clientX, y: e.clientY };
    };
    const up = (e: PointerEvent) => {
      const p = press.current;
      if (p?.tid && Math.hypot(e.clientX - p.x, e.clientY - p.y) < 3 && splitToken(bookRef.current.sb.world, p.tid)[0]) api.current.select(p.tid);
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
    };
  }, []);
  const onStatus = useCallback((st: DragStatus<SB>) => {
    dragOn.current = st.type === "dragging";
  }, []);
  const onDrag = useCallback((s: SB) => dragOn.current && setLive(s), []);
  const onDrop = useCallback(
    (s: SB) => {
      dragOn.current = false;
      setLive(undefined);
      const last = s.last;
      const next: SB = { ...s, last: undefined, hint: undefined, pose: undefined, zones: undefined };
      if (last && (last.kind === "step" || last.kind === "time")) {
        bloomDelay.current = last.kind === "step" ? 260 : 0;
        commit({ ...next, sel: nextSel(next.world, next.sel, last.lines) }, last);
      } else if (last?.kind === "refused" && s.hint) {
        bloomDelay.current = 0;
        // Kept on the tape, as the library's history keeps refusals. Nothing moved.
        commit(next, last);
        showNotice(s.hint.tokenId, last.reason, last.tone, last.guard ? `${last.machine}.${last.guard}` : undefined, last.event);
      } else setBook((b) => ({ ...b, sb: { ...b.sb, sel: next.sel } }));
    },
    [commit, showNotice],
  );
  const dragging = !!live?.hint;
  const timeDrag = !!live && !live.hint;

  // ---------- hover ----------
  const [hover, setHover] = useState<Hover | undefined>();
  const hoverTimer = useRef<number | undefined>(undefined);
  const setHoverSoon = useCallback((h?: Hover) => {
    clearTimeout(hoverTimer.current);
    // A little intent before a state opens up; doors and arrows answer at once.
    if (h?.type === "state") hoverTimer.current = window.setTimeout(() => setHover(h), 60);
    else setHover(h);
  }, []);
  useEffect(() => {
    if (dragging || timeDrag) {
      clearTimeout(hoverTimer.current);
      setHover(undefined);
    }
  }, [dragging, timeDrag]);

  const [fog, setFog] = useState(() => /[?&]fog\b/.test(location.hash));
  const [peekOn, setPeekOn] = useState(false);
  const [alt, setAlt] = useState(false);
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key === "Alt") setAlt(true);
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        const b = bookRef.current;
        goTo(e.shiftKey ? b.head + 1 : b.head - 1);
      }
    };
    const up = (e: KeyboardEvent) => e.key === "Alt" && setAlt(false);
    const blur = () => setAlt(false);
    addEventListener("keydown", down);
    addEventListener("keyup", up);
    addEventListener("blur", blur);
    return () => {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", blur);
    };
  }, [goTo]);
  const peek = (peekOn || alt) && !dragging;

  // ---------- actions ----------
  const spawn = () => {
    const ev = defaultBirthEvent(sb.world, focus);
    if (!ev) return;
    const res = birth(sb, ev);
    if (!res.ok) return;
    bloomDelay.current = 0;
    commit({ ...snap(sb), world: res.world, nextId: sb.nextId + 1, sel: tokenId(res.rowId, machinesOn(sb.world, focus)[0].name) }, { kind: "step", lines: res.lines });
  };
  const toggleGuard = (key: string) => {
    const isOff = sb.off.includes(key);
    const off = isOff ? sb.off.filter((k) => k !== key) : [...sb.off, key];
    bloomDelay.current = 0;
    commit({ ...snap(sb), off, world: norm(sb.world, off) }, { kind: "guard", key, off: !isOff });
  };
  const switchFocus = (t: string) => {
    books.current.set(focus, bookRef.current);
    setHover(undefined);
    setFocus(t);
    setBook(books.current.get(t) ?? fresh(scenario, t));
  };
  const takeDoor = (d: PlacedDoor) => {
    if (d.tone === "ok" && d.result) {
      bloomDelay.current = 260;
      setHover(undefined);
      commit({ ...snap(sb), world: d.result.world, sel: nextSel(d.result.world, d.tokenId, d.result.last.kind === "step" ? d.result.last.lines : []) }, d.result.last);
    } else if (d.reason) showNotice(d.tokenId, d.reason, d.tone, d.guard ? `${d.machine}.${d.guard}` : undefined, d.event);
  };

  const pathTimers = useRef<number[]>([]);
  const walkTo = (machine: string, kind: string) => {
    const cur = bookRef.current.sb;
    const row = focalRow(cur.world, cur.sel, machine);
    if (!row || row.states[machine]?.kind === kind) return;
    const tid = tokenId(row._id, machine);
    const steps = cachedPath(cur, row._id, machine, kind);
    pathTimers.current.forEach(clearTimeout);
    if (!steps) {
      showNotice(tid, `No way to ${kind} from here`, "sender");
      return;
    }
    setHover(undefined);
    pathTimers.current = steps.map((st, i) =>
      window.setTimeout(() => {
        const now = bookRef.current.sb;
        bloomDelay.current = 260;
        commit({ ...snap(now), world: st.world, sel: tid }, st.last);
      }, 120 + i * 760),
    );
  };

  const api = useRef({ select: (_tid: string) => {} });
  api.current = {
    select: (tid) => {
      bloomDelay.current = 0;
      setBook((b) => ({ ...b, sb: { ...b.sb, sel: tid } }));
    },
  };

  // ---------- what the map shows ----------
  // Mid time-pull the map follows the lever, so a timer door fills and bursts as you pass it.
  const shown: SB = timeDrag ? { ...live!, world: live!.scrub > 0 ? viewOf(live!) : live!.world, off: sb.off } : sb;
  const activeTid = dragging ? live!.hint!.tokenId : sb.sel;
  const [activeRow] = activeTid ? splitToken(shown.world, activeTid) : [""];
  const placed = useMemo(() => (geo ? placeTokens({ ...shown, pose: undefined }, shown.world, geo) : new Map()), [geo, shown.world, shown.sel]); // eslint-disable-line react-hooks/exhaustive-deps
  // Every machine on the active row opens its doors: an order's payment and its fulfillment are one thing.
  const doorSets: DoorSet[] = [];
  if (geo && activeRow && shown.world.rows[activeRow]) {
    const row = shown.world.rows[activeRow];
    const lastH = row.history.at(-1);
    for (const [machine, st] of Object.entries(row.states)) {
      const tid = tokenId(activeRow, machine);
      doorSets.push({
        tid,
        key: `${tid}|${st.kind}|${row.history.length}`,
        center: placed.get(tid),
        doors: placedDoors(geo, shown, activeRow, machine),
        fired: lastH && lastH.by === "timer" && lastH.machine === machine ? lastH.event : undefined,
      });
    }
  }
  const doors = doorSets.flatMap((x) => x.doors);
  const hoverDoor = hover?.type === "door" ? doors.find((d) => doorId(d) === hover.id) : undefined;
  const hoverState = hover?.type === "state" ? hover : undefined;
  const hoverEdge = hover?.type === "edge" ? hover : undefined;

  const routed = useMemo(() => (geo && hoverState && !dragging ? routeTo(sb, geo, hoverState.machine, hoverState.kind) : undefined), [geo, sb, hoverState?.machine, hoverState?.kind, dragging]); // eslint-disable-line react-hooks/exhaustive-deps

  const aim = dragging && live!.hint!.aim !== undefined ? { ...live!.hint!, to: live!.hint!.to, tone: live!.hint!.tone } : dragging ? { ...live!.hint!, to: undefined } : undefined;
  const looks = useMemo<Looks | undefined>(
    () =>
      geo
        ? computeLooks({
            sb: shown,
            view: dragging ? live!.world : shown.world,
            geo,
            aim: aim && { machine: aim.machine, tokenId: aim.tokenId, rowId: aim.rowId, from: aim.from, to: aim.to, event: aim.event, tone: aim.tone, onState: aim.aim?.startsWith("state-") },
            hoverState,
            hoverEdge,
            hoverDoor: hoverDoor && { machine: hoverDoor.machine, from: hoverDoor.from, to: hoverDoor.to, event: hoverDoor.event, tone: hoverDoor.tone },
            // What else an open door would move: the version it creates, the parent it tells.
            linked: hoverDoor?.result?.last.kind === "step" ? hoverDoor.result.last.lines.slice(1).filter((l) => l.from !== l.to).map((l) => ({ machine: l.machine, from: l.from, to: l.to })) : undefined,
            fog,
            peek,
            played: routed?.played,
          })
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [geo, shown, live, dragging, aim?.aim, aim?.tokenId, hoverState?.machine, hoverState?.kind, hoverEdge?.edge, hoverDoor && doorId(hoverDoor), fog, peek, routed],
  );

  const scene = useMemo(() => (geo ? makeScene(geo) : undefined), [geo]);
  // The same element between renders, so hovering (which re-renders this page) never re-renders Dragology.
  const renderer = useMemo(
    () => (geo && scene ? <DraggableRenderer draggable={scene} state={sb} onDropState={onDrop} onDragState={onDrag} onDragStatus={onStatus} width={size.w} height={size.h} /> : null),
    [geo, scene, sb, onDrop, onDrag, onStatus, size.w, size.h],
  );

  // ---------- pointer over the map ----------
  const pointAt = (e: RPointerEvent | RMouseEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const same = (a?: Hover, b?: Hover) => JSON.stringify(a) === JSON.stringify(b);
  const lastHit = useRef<Hover | undefined>(undefined);
  const onMove = (e: RPointerEvent) => {
    if (!geo || !looks || e.buttons || dragging || timeDrag) return;
    const overToken = !!(e.target as Element).closest?.("[data-tok], #knob, #track");
    const { x, y } = pointAt(e);
    const h = overToken ? undefined : hitTest(geo, looks, peek ? [] : doors, x, y);
    if (same(h, lastHit.current)) return;
    lastHit.current = h;
    setHoverSoon(h);
  };
  const onLeave = () => {
    lastHit.current = undefined;
    setHoverSoon(undefined);
  };
  const onClick = (e: RMouseEvent) => {
    const p = press.current;
    if (!geo || !looks || p?.tid || (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 4)) return;
    if ((e.target as Element).closest?.("[data-tok], #knob, #track")) return;
    const { x, y } = pointAt(e);
    const h = hitTest(geo, looks, peek ? [] : doors, x, y);
    if (h?.type === "door") {
      const d = doors.find((x) => doorId(x) === h.id);
      if (d) takeDoor(d);
    } else if (h?.type === "state") walkTo(h.machine, h.kind);
  };

  // ---------- the card ----------
  let card: ReactNode = null;
  if (geo && !dragging && !timeDrag) {
    if (hoverDoor) {
      const set = doorSets.find((s) => s.tid === hoverDoor.tokenId);
      card = <DoorCard geo={geo} sb={sb} door={hoverDoor} from={set?.center ?? hoverDoor} />;
    } else if (hoverEdge) {
      const p = geo.panels.find((q) => q.machine === hoverEdge.machine);
      const e = p?.layout.edges.find((x) => x.id === hoverEdge.edge);
      const anchor = edgeAnchor(geo, hoverEdge.machine, hoverEdge.edge);
      if (p && e && anchor) card = <EdgeCard geo={geo} sb={sb} machine={p.machine} ts={transitionsOf(manifest(scenario, p.machine), e)} anchor={anchor} from={{ x: anchor.x - 1, y: anchor.y + anchor.h / 2 }} />;
    }
  }

  const aimGuard = dragging && live!.hint!.guard ? `${live!.hint!.machine}.${live!.hint!.guard}` : hoverDoor?.guard ? `${hoverDoor.machine}.${hoverDoor.guard}` : notice?.guard;
  const type = entityType(scenario, focus);
  const cursor = hover?.type === "door" || hover?.type === "state" ? "pointing" : "";

  return (
    <div className="sd">
      <header className="sd-top">
        <div className="sd-tabs">
          {tables.map((t) => (
            <button key={t} className={t === focus ? "on" : ""} onClick={() => switchFocus(t)}>
              {entityType(scenario, t)?.singular ?? t}
            </button>
          ))}
        </div>
        <button className="sd-icon" title={`New ${type?.singular.toLowerCase()}`} onClick={spawn}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>
        </button>
        <div className="sd-spacer" />
        <button className={`sd-icon ${peek ? "on" : ""}`} title="Everything at full strength (hold ⌥)" aria-pressed={peekOn} onClick={() => setPeekOn(!peekOn)}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="3.5" cy="4" r="1.8" />
            <circle cx="12.5" cy="4" r="1.8" />
            <circle cx="8" cy="12.5" r="1.8" />
            <path d="M5.5 4h5M4.5 5.6l2.4 5.1M11.5 5.6l-2.4 5.1" />
          </svg>
        </button>
        <button className={`sd-icon ${fog ? "on" : ""}`} title={fog ? "Fog on: only what you've reached" : "Fog"} aria-pressed={fog} onClick={() => setFog(!fog)}>
          <svg width="18" height="16" viewBox="0 0 18 16"><path d="M5 12.5h8.2a3 3 0 00.3-6 4.3 4.3 0 00-8.3-.9A3.4 3.4 0 005 12.5z" fill={fog ? "currentColor" : "none"} fillOpacity={0.14} stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /></svg>
        </button>
        <div className="sd-sep" />
        <button className="sd-icon" title="Back (⌘Z)" disabled={book.head <= 0} onClick={() => goTo(book.head - 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M6 4L2.5 7.5 6 11M3 7.5h6.5a3.5 3.5 0 010 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <button className="sd-icon" title="Forward (⇧⌘Z)" disabled={book.head >= book.entries.length - 1} onClick={() => goTo(book.head + 1)}>
          <svg width="16" height="16" viewBox="0 0 16 16"><path d="M10 4l3.5 3.5L10 11M13 7.5H6.5a3.5 3.5 0 000 7H8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
        <Info align="right">
          <p><b>A sandbox for {type?.plural.toLowerCase()}.</b> The whole machine is drawn faint; the token's state is lit.</p>
          <p>The pills around the token are its doors: the events it can take right now, each placed toward where it leads. Drag the token through one, or onto the state it leads to. Clicking a door works too. A struck door is shut by a guard; a chain door opens from another machine; a clock door opens on its own when you pull time past it.</p>
          <p>Hover a state for its arrows in (blue) and out, and the doors that get there from here. Click it to go. Hover a door or an arrow for what it checks and does.</p>
          <p>Hold <kbd>⌥</kbd> to see everything. The cloud turns on fog: only what you've reached shows.</p>
          <Legend />
        </Info>
      </header>
      <div className="sd-body">
        <div className={`sd-canvas ${cursor}`} ref={canvas} onPointerMove={onMove} onPointerLeave={onLeave} onClick={onClick}>
          {geo && looks && (
            <SpotMap
              geo={geo}
              scenario={scenario}
              focus={focus}
              world={shown.world}
              looks={looks}
              placed={placed}
              doorSets={doorSets}
              bloomDelay={bloomDelay.current}
              hint={live?.hint}
              dragging={dragging}
              hoverDoor={hoverDoor}
              hoverState={hoverState}
              route={routed?.route}
              trail={trail}
              notice={notice}
              peek={peek}
            />
          )}
          <div className="sd-drag">{renderer}</div>
          {card}
        </div>
        <aside className="sd-side">
          <RowCard sb={sb} />
          <Guards sb={sb} tables={related} aim={aimGuard} onToggle={toggleGuard} />
          <Tape book={book} onPick={goTo} />
        </aside>
      </div>
    </div>
  );
}

// ---------- sidebar ----------

function Legend() {
  const items: { kind: SenderKind; label: string }[] = [
    { kind: "person", label: "a person (named when there's more than one role)" },
    { kind: "server", label: "your server" },
    { kind: "timer", label: "a timer, with its countdown" },
    { kind: "link", label: "another machine" },
  ];
  return (
    <div className="sd-legend">
      {items.map((it) => (
        <div key={it.kind}>
          <svg width="14" height="14" viewBox="-7 -7 14 14">
            <Glyph kind={it.kind} p={0.65} color={it.kind === "timer" ? "#6b5bd6" : "#8b857d"} />
          </svg>
          <span>{it.label}</span>
        </div>
      ))}
    </div>
  );
}

function Info({ children, align }: { children: ReactNode; align?: "right" }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    addEventListener("mousedown", close);
    return () => removeEventListener("mousedown", close);
  }, [open]);
  return (
    <span className="sd-info" ref={ref}>
      <button className={open ? "on" : ""} onClick={() => setOpen(!open)} aria-label="About">
        i
      </button>
      {open && <div className={`sd-pop ${align ?? ""}`}>{children}</div>}
    </span>
  );
}

function RowCard({ sb }: { sb: SB }) {
  const [rowId] = sb.sel ? splitToken(sb.world, sb.sel) : [""];
  const row = sb.world.rows[rowId];
  if (!row) return null;
  return (
    <section className="sd-card-row">
      <div className="sd-row-head">
        <span className="sd-row-name">{row.name}</span>
        <Info>
          <p>The selected row, as Convex stores it. Each machine's state is one field: a union tagged by <code>kind</code>, holding only that state's data.</p>
        </Info>
      </div>
      <pre className="sd-code">
        {Object.entries(row.states).map(([m, s]) => {
          const field = manifest(sb.world, m).field;
          const data = Object.entries(s.data).map(([k, v]) => `, ${k}: ${typeof v === "number" && v > 1e12 ? "…" : JSON.stringify(v)}`).join("");
          return (
            <div key={m}>
              <span className="k">{field}</span>: {"{ "}kind: <b>"{s.kind}"</b>{data}{" }"}
            </div>
          );
        })}
      </pre>
    </section>
  );
}

function Guards({ sb, tables, aim, onToggle }: { sb: SB; tables: string[]; aim?: string; onToggle: (key: string) => void }) {
  const ms = tables.flatMap((t) => machinesOn(sb.world, t)).filter((m) => guardsOf(m).length);
  return (
    <section className="sd-sec">
      <h3>
        Guards
        <Info>
          <p>Every check a transition makes before it's allowed. Switch one off and its doors shut, as if the check had failed for these rows. Each one's refusal message is behind its ⓘ.</p>
        </Info>
      </h3>
      {!ms.length && <p className="sd-empty">No guards here.</p>}
      {ms.map((m) => (
        <div key={m.name} className="sd-guard-group">
          {ms.length > 1 && <div className="sd-machine">{m.name}</div>}
          {guardsOf(m).map((g) => {
            const key = `${m.name}.${g}`;
            const off = sb.off.includes(key);
            return (
              <div key={key} className={`sd-guard ${aim === key ? "aim" : ""}`}>
                <button className={`sd-switch ${off ? "off" : ""}`} onClick={() => onToggle(key)} aria-label={`${g} ${off ? "off" : "on"}`}>
                  <span />
                </button>
                <span className={`sd-gname ${off ? "off" : ""}`}>{g}</span>
                <Info align="right">
                  <p className="sd-refusal">{m.guards[g]}</p>
                </Info>
              </div>
            );
          })}
        </div>
      ))}
    </section>
  );
}

function Tape({ book, onPick }: { book: Book; onPick: (i: number) => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = list.current?.querySelector(".head");
    el?.scrollIntoView({ block: "nearest" });
  }, [book.head, book.entries.length]);
  return (
    <section className="sd-sec sd-tape-sec">
      <h3>
        Tape
        <Info>
          <p>Every event in order: who sent it, and every row it moved. Refusals are kept too.</p>
          <p>Click any step to go back to just after it. Your next move starts a new branch from there.</p>
        </Info>
      </h3>
      <div className="sd-tape" ref={list}>
        {book.entries.map((e, i) => (
          <button key={e.id} className={`sd-entry ${i === book.head ? "head" : ""} ${i > book.head ? "future" : ""}`} onClick={() => onPick(i)}>
            <EntryBody last={e.last} />
          </button>
        ))}
      </div>
    </section>
  );
}

function LineView({ l, first }: { l: Line; first: boolean }) {
  return (
    <div className={`sd-line ${first ? "" : "linked"}`}>
      {!first && <span className="sd-via">↳</span>}
      <span className="sd-who">{l.name}</span>
      <span className="sd-ev">{l.event}</span>
      <span className="sd-to">→ {l.to}</span>
      {first && <span className="sd-by">{l.by}</span>}
    </div>
  );
}

function EntryBody({ last }: { last: Entry["last"] }) {
  if (last.kind === "step") return <>{last.lines.map((l, i) => <LineView key={i} l={l} first={i === 0} />)}</>;
  if (last.kind === "time")
    return (
      <>
        <div className="sd-line time">
          <span className="sd-ev">◷ +{formatSpan(last.ms)}</span>
          {!last.lines.length && <span className="sd-to">nothing due</span>}
        </div>
        {last.lines.map((l, i) => <LineView key={i} l={l} first={false} />)}
      </>
    );
  if (last.kind === "refused")
    return (
      <>
        <div className="sd-line refused">
          <span className="sd-who">{last.name}</span>
          <span className="sd-ev">{last.event ?? "?"}</span>
          <span className="sd-no">⊘</span>
        </div>
        <div className={`sd-reason ${last.tone}`}>{last.reason}</div>
      </>
    );
  if (last.kind === "guard")
    return (
      <div className="sd-line guard">
        <span className={`sd-dot ${last.off ? "off" : ""}`} />
        <span className="sd-ev">{last.key.split(".")[1]}</span>
        <span className="sd-to">{last.off ? "off" : "on"}</span>
      </div>
    );
  return null;
}
