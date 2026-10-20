import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { probeSchema } from "./timerProbe.fixture";
import { historyOf, modules, withComponent } from "./test.setup";

// Timers on a stay-put transition, with the counter machine in
// timerProbe.fixture.ts: TICK stays running and counts, REFUSED is always
// refused by its guard, and history is off, so the refusal goes to the logs.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const create = makeFunctionReference<"mutation", Record<string, never>, { status: "done"; id: string }>("timerProbe.fixture:create");
const keep = makeFunctionReference<"mutation", { id: string }>("timerProbe.fixture:keep");
const purge = makeFunctionReference<"mutation", { id: string }>("timerProbe.fixture:purge");

test("a stay-put after timer repeats, and a refused one is spent and logged with history off", async () => {
  const t = withComponent(convexTest(probeSchema, modules));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const { id } = await t.mutation(create, {});
  // Advance separately: periodic timers deliberately never finishAll.
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(1_000);
    await t.finishInProgressScheduledFunctions();
  }
  const row = await t.run((ctx) => ctx.db.query("counters").unique());
  expect(row!.state).toEqual({ kind: "running", ticks: 3 });
  expect(await historyOf(t, "counter", id)).toEqual([]);
  expect(log).toHaveBeenCalledWith(`counter ${id}: refused REFUSED. Deliberately refused.`);
  expect(row!.stateTimers).toMatchObject([{ event: "TICK", dueAt: Date.now() + 1_000 }]);
  await t.mutation(purge, { id });
});

test("staying in the state preserves existing after timers and leaves refused timers spent", async () => {
  const t = withComponent(convexTest(probeSchema, modules));
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const { id } = await t.mutation(create, {});
  vi.advanceTimersByTime(2_000);
  await t.finishInProgressScheduledFunctions();
  expect(log).toHaveBeenCalledWith(expect.stringContaining("refused REFUSED"));
  vi.advanceTimersByTime(500);
  await t.mutation(keep, { id });
  const timers = (await t.run((ctx) => ctx.db.query("counters").unique()))!.stateTimers;
  expect(timers.map((timer) => [timer.event, timer.dueAt - Date.now()]).sort()).toEqual([["TICK", 500]]);
  await t.mutation(purge, { id });
});
