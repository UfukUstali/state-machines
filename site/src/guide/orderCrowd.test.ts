import { describe, expect, it } from "vitest";
import { machine } from "../data";
import { CrowdOf, waysOut, type Crowd, type CrowdMove } from "./orderCrowd";

const order = machine("order");
const crowdOf = new CrowdOf(order, { least: 3, most: 6, linger: 3, weights: { CANCEL: 0.2, COLLECT: 1.4 } });

function run(seed: number, steps: number) {
  let crowd = crowdOf.start(seed);
  const seen: { before: Crowd; move: CrowdMove; after: Crowd }[] = [];
  for (let i = 0; i < steps; i++) {
    const { crowd: after, move } = crowdOf.step(crowd);
    seen.push({ before: crowd, move, after });
    crowd = after;
  }
  return seen;
}

describe("a crowd of made-up orders", () => {
  it("only makes moves the order machine's rules allow", () => {
    for (const { before, move, after } of run(7, 2000)) {
      const rule = order.transitions.find((item) => item.from === move.from && item.event === move.event && item.to === move.to);
      expect(rule, `${move.from} --${move.event}--> ${move.to}`).toBeDefined();
      const was = before.rows.find((row) => row.id === move.row);
      if (move.from === "start") expect(was).toBeUndefined();
      else expect(was?.state).toBe(move.from);
      expect(after.rows.find((row) => row.id === move.row)?.state).toBe(move.to);
      // A timer's move is one of its state's timers.
      if (move.by === "timer") expect(order.states.find((state) => state.kind === move.from)?.timers.map((timer) => timer.event)).toContain(move.event);
    }
  });

  it("makes exactly one move a step, by one row, with the rest left where they were", () => {
    for (const { before, move, after } of run(11, 500)) {
      for (const row of after.rows) {
        if (row.id === move.row) continue;
        expect(before.rows.find((each) => each.id === row.id)?.state).toBe(row.state);
      }
      expect(after.seq).toBe(before.seq + 1);
    }
  });

  it("keeps the crowd between its least and its most, in the order it was placed, over many steps", () => {
    const states = new Set<string>();
    const events = new Set<string>();
    for (const { before, move, after } of run(3, 5000)) {
      expect(after.rows.length).toBeGreaterThanOrEqual(crowdOf.least);
      expect(after.rows.length).toBeLessThanOrEqual(crowdOf.most);
      // The rows that stayed keep their order, with any new one at the end: a list of them never shuffles.
      const ids = after.rows.map((row) => row.id);
      expect([...ids].sort((p, q) => p - q)).toEqual(ids);
      const stayed = before.rows.map((row) => row.id).filter((id) => ids.includes(id));
      expect(ids.slice(0, stayed.length)).toEqual(stayed);
      // At most one leaves a step, so no row in a list moves up by more than one.
      expect(before.rows.length - stayed.length).toBeLessThanOrEqual(1);
      expect(new Set(after.rows.map((row) => row.name)).size).toBe(after.rows.length);
      states.add(move.to);
      events.add(move.event);
    }
    // Over a long run every state is reached and every move away from a state is made, timers too.
    expect([...states].sort()).toEqual(order.states.map((state) => state.kind).sort());
    const all = new Set(order.states.flatMap((state) => waysOut(order, state.kind).map((way) => way.event)));
    for (const event of all) expect(events).toContain(event);
  });

  it("lets finished orders go after they've lingered, and places new ones", () => {
    const seen = run(5, 400);
    const left = new Set<number>();
    let crowd = crowdOf.start(5);
    for (let i = 0; i < 400; i++) {
      const next = crowdOf.step(crowd);
      for (const row of next.left) {
        expect(crowdOf.isFinal(row.state)).toBe(true);
        left.add(row.id);
      }
      crowd = next.crowd;
    }
    expect(left.size).toBeGreaterThan(50);
    expect(seen.filter(({ move }) => move.from === "start").length).toBeGreaterThan(50);
  });

  it("starts already going, with orders spread across several states", () => {
    const crowd = crowdOf.start(1);
    expect(new Set(crowd.rows.map((row) => row.state)).size).toBeGreaterThanOrEqual(3);
  });

  it("runs the same way every time from the same seed, and another way from another", () => {
    const moves = (seed: number) => run(seed, 300).map(({ move }) => `${move.row}:${move.from}>${move.to}`);
    expect(moves(42)).toEqual(moves(42));
    expect(moves(42)).not.toEqual(moves(43));
    expect(crowdOf.start(9)).toEqual(crowdOf.start(9));
  });
});
