// A small, steady crowd of made-up rows moving through a machine on their own, for a figure that shows what
// the live viewer shows without a backend. Every move is one the machine's rules allow: rows are born by
// its start transitions, sent its events, and moved on by its timers, all read from the manifest.
//
// It runs on a clock of its own. Each row, as it enters a state, draws when each of its ways out would
// happen: an event after a random wait, a timer at its own deadline. The soonest wins. `step` jumps to the
// next thing that happens anywhere in the crowd, so each step is exactly one move, however far apart they
// are on that clock. Finished rows leave a few steps later, one a step at most, and new ones are placed,
// so the crowd stays between `least` and `most` and it can run for ever. Rows are kept in the order they
// were placed: a new one joins the end.
import type { Manifest } from "@viewer/types";

export type CrowdRow = {
  id: number;
  name: string;
  state: string;
  /** The step it reached a final state at. */
  doneAt?: number;
  /** When it moves next, on the crowd's clock, and how. */
  next?: { at: number; event: string; to: string };
};

export type CrowdMove = { seq: number; row: number; from: string; to: string; event: string; by: "start" | "event" | "timer" };

export type Crowd = {
  rows: CrowdRow[];
  /** Moves made so far: the last one's `seq`. */
  seq: number;
  /** The crowd's clock, in the manifest's milliseconds. */
  clock: number;
  /** When the next row is placed, on the crowd's clock. */
  placeAt: number;
  nextId: number;
  seed: number;
};

export type CrowdOptions = {
  /** The fewest rows in the crowd once it's going, and the most. */
  least?: number;
  most?: number;
  /** Steps a finished row stays before it leaves. */
  linger?: number;
  /** How likely each event is, against 1 for the rest: lower, and it happens less often. */
  weights?: Record<string, number>;
  /** The longest a timer runs, on the crowd's clock: long ones are shortened so they're seen. */
  longestTimer?: number;
  /** Names to give rows. */
  names?: string[];
};

const MINUTE = 60_000;
const NAMES = ["Ada", "Ben", "Cleo", "Dev", "Esi", "Finn", "Gus", "Hana", "Ivo", "Jun", "Kit", "Lena", "Milo", "Nia", "Omar", "Pia", "Raj", "Sol", "Tess", "Uma", "Vik", "Wren", "Yara", "Zed"];

/** A row's ways out of a state: its events and timers that lead somewhere else, read from the manifest. */
export function waysOut(manifest: Manifest, from: string) {
  const timers = manifest.states.find((state) => state.kind === from)?.timers ?? [];
  return manifest.transitions
    .filter((item) => item.from === from && item.to !== null && item.to !== from)
    .map((item) => {
      const timer = timers.find((each) => each.event === item.event);
      return { event: item.event, to: item.to as string, timer: timer ? (timer.after ?? MINUTE) : undefined };
    });
}

/** A seeded random number in [0, 1), and the next seed. */
function random(seed: number): [number, number] {
  let t = (seed + 0x6d2b79f5) | 0;
  const next = t;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

export class CrowdOf {
  readonly least: number;
  readonly most: number;
  readonly linger: number;
  private readonly weights: Record<string, number>;
  private readonly longest: number;
  private readonly names: string[];
  private readonly finals: Set<string>;
  private readonly births: { event: string; to: string }[];

  constructor(
    readonly manifest: Manifest,
    options: CrowdOptions = {},
  ) {
    this.least = options.least ?? 3;
    this.most = options.most ?? 6;
    this.linger = options.linger ?? 3;
    this.weights = options.weights ?? {};
    this.longest = options.longestTimer ?? 6 * MINUTE;
    this.names = options.names ?? NAMES;
    this.finals = new Set(manifest.states.filter((state) => state.final || waysOut(manifest, state.kind).length === 0).map((state) => state.kind));
    this.births = manifest.transitions.filter((item) => item.from === "start" && item.to).map((item) => ({ event: item.event, to: item.to as string }));
    if (!this.births.length) throw new Error(`${manifest.name} has no start transition to place a row by`);
  }

  /** A crowd already going: `warm` moves in, with rows spread across the states. */
  start(seed: number, warm = 16): Crowd {
    let crowd: Crowd = { rows: [], seq: 0, clock: 0, placeAt: 0, nextId: 1, seed };
    for (let i = 0; i < warm; i++) crowd = this.step(crowd).crowd;
    return crowd;
  }

  /** The next move anywhere in the crowd, and the crowd after it. Never changes the crowd it's given. */
  step(given: Crowd): { crowd: Crowd; move: CrowdMove; left: CrowdRow[] } {
    let seed = given.seed;
    const roll = () => {
      const [value, next] = random(seed);
      seed = next;
      return value;
    };
    const seq = given.seq + 1;
    // The finished row that's lingered longest leaves, while the crowd is above its least: one a step, so a
    // list of them never loses two rows at once.
    const left: CrowdRow[] = [];
    let rows = given.rows;
    const done = rows.filter((row) => row.doneAt !== undefined && given.seq - row.doneAt >= this.linger).sort((p, q) => p.doneAt! - q.doneAt!)[0];
    if (done && rows.length > this.least) {
      left.push(done);
      rows = rows.filter((each) => each !== done);
    }
    // A full crowd of finished rows has nothing to do: the oldest makes room for a new one.
    const live = rows.filter((row) => row.next);
    if (!live.length && rows.length >= this.most && !left.length) {
      const oldest = rows.reduce((p, q) => ((p.doneAt ?? 0) <= (q.doneAt ?? 0) ? p : q));
      left.push(oldest);
      rows = rows.filter((each) => each !== oldest);
    }
    // The soonest of: each live row's next move, and the next row placed (while there's room).
    const soonest = live.reduce<CrowdRow | undefined>((p, q) => (!p || q.next!.at < p.next!.at ? q : p), undefined);
    const place = rows.length < this.most && (!soonest || rows.length < this.least || given.placeAt <= soonest.next!.at);
    if (place) {
      // Below its least, the crowd fills up at once.
      const clock = rows.length < this.least ? given.clock : Math.max(given.clock, given.placeAt);
      const birth = this.births[Math.floor(roll() * this.births.length)];
      const used = new Set(rows.map((row) => row.name));
      const free = this.names.filter((name) => !used.has(name));
      const name = free.length ? free[Math.floor(roll() * free.length)] : `Order ${given.nextId}`;
      const row = this.enter({ id: given.nextId, name, state: birth.to }, clock, roll, seq);
      const move: CrowdMove = { seq, row: row.id, from: "start", to: birth.to, event: birth.event, by: "start" };
      const placeAt = clock + this.wait(roll, 0.9 * MINUTE);
      return { crowd: { rows: [...rows, row], seq, clock, placeAt, nextId: given.nextId + 1, seed }, move, left };
    }
    const row = soonest!;
    const next = row.next!;
    const by = waysOut(this.manifest, row.state).find((way) => way.event === next.event)?.timer !== undefined ? "timer" : "event";
    const moved = this.enter({ ...row, state: next.to }, next.at, roll, seq);
    const move: CrowdMove = { seq, row: row.id, from: row.state, to: next.to, event: next.event, by };
    return { crowd: { ...given, rows: rows.map((each) => (each === row ? moved : each)), seq, clock: next.at, seed }, move, left };
  }

  /** How many rows are in each state. */
  counts(crowd: Crowd): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const row of crowd.rows) counts[row.state] = (counts[row.state] ?? 0) + 1;
    return counts;
  }

  isFinal(state: string) {
    return this.finals.has(state);
  }

  /** A row arriving in a state at `clock`: what it does next, or when it finished. */
  private enter(row: CrowdRow, clock: number, roll: () => number, seq: number): CrowdRow {
    if (this.finals.has(row.state)) return { ...row, next: undefined, doneAt: seq };
    const ways = waysOut(this.manifest, row.state);
    // An event waits, on average, a little less than the state's shortest timer: most rows are moved on by
    // someone, and a few run out of time.
    const shortest = Math.min(...ways.flatMap((way) => (way.timer === undefined ? [] : [this.timerOf(way.timer)])));
    const typical = Number.isFinite(shortest) ? shortest * 0.7 : 2 * MINUTE;
    const draws = ways.map((way) => ({ ...way, at: clock + (way.timer !== undefined ? this.timerOf(way.timer) : this.wait(roll, typical / (this.weights[way.event] ?? 1))) }));
    const first = draws.reduce((p, q) => (q.at < p.at ? q : p));
    return { ...row, doneAt: undefined, next: { at: first.at, event: first.event, to: first.to } };
  }

  private timerOf(after: number) {
    return Math.min(after, this.longest);
  }

  /** A random wait, `mean` on average (an exponential draw, cut off at four times the mean). */
  private wait(roll: () => number, mean: number) {
    return Math.min(4 * mean, -Math.log(1 - roll() * 0.999) * mean);
  }
}
