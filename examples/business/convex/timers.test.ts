import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { probeSchema } from "./timerProbe.fixture";
import { advanceTime, listHistoryOf, modules, withComponent } from "./test.setup";

// Timers on a stay-put transition, with the counter machine in
// timerProbe.fixture.ts: TICK stays running and counts, from a deadline the
// library owns; LATE stays stuck without moving its own deadline, which is a
// STILL_DUE failure. History is off, and failures are recorded anyway.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Counter = { state: { kind: string; ticks?: number; tickAt?: number; lateAt?: number } };
const create = makeFunctionReference<"mutation", Record<string, never>, { id: string; from: "start"; to: string }>("timerProbe.fixture:create");
const keep = makeFunctionReference<"mutation", { id: string }>("timerProbe.fixture:keep");
const stick = makeFunctionReference<"mutation", { id: string }>("timerProbe.fixture:stick");
const finish = makeFunctionReference<"mutation", { id: string }>("timerProbe.fixture:finish");
const purge = makeFunctionReference<"mutation", { id: string }>("timerProbe.fixture:purge");
const listFailingTimers = makeFunctionReference<"query", Record<string, never>, { event: string; subject: string; error: string; attempts: number }[]>(
  "timerProbe.fixture:listFailingTimers",
);
const retryFailingTimers = makeFunctionReference<"mutation", { machine?: string }, number>("timerProbe.fixture:retryFailingTimers");
const setup = () => {
  const t = withComponent(convexTest(probeSchema, modules));
  const counter = (id: string) => t.run(async (ctx) => (await ctx.db.get("counters", id as never)) as Counter | null);
  return { t, counter };
};

test("a stay-put after timer repeats, each time from its own firing, with history off", async () => {
  const { t, counter } = setup();
  const { id } = await t.mutation(create, {});
  expect((await counter(id))!.state).toEqual({ kind: "running", ticks: 0, tickAt: Date.now() + 1_000 });
  await advanceTime(t, 3_000);
  expect((await counter(id))!.state).toEqual({ kind: "running", ticks: 3, tickAt: Date.now() + 1_000 });
  expect(await listHistoryOf(t, "counter", id)).toEqual([]);
  await t.mutation(purge, { id });
});

test("staying in the state keeps an after timer's deadline, though the effect leaves it out", async () => {
  const { t, counter } = setup();
  const { id } = await t.mutation(create, {});
  const { tickAt } = (await counter(id))!.state;
  await advanceTime(t, 500);
  await t.mutation(keep, { id });
  expect((await counter(id))!.state).toEqual({ kind: "running", ticks: 0, tickAt });
  await advanceTime(t, 500);
  expect((await counter(id))!.state).toMatchObject({ ticks: 1, tickAt: tickAt! + 1_000 });
  await t.mutation(purge, { id });
});

test("an at timer whose step stays put without a later deadline is STILL_DUE: recorded, and other rows go on", async () => {
  const { t, counter } = setup();
  const { id: stuck } = await t.mutation(create, {});
  const { id: other } = await t.mutation(create, {});
  await t.mutation(stick, { id: stuck });
  const { lateAt } = (await counter(stuck))!.state;
  await advanceTime(t, 2_000);
  expect(await t.query(listFailingTimers, {})).toEqual([
    {
      machine: "counter",
      subject: stuck,
      state: "stuck",
      event: "LATE",
      dueAt: lateAt,
      error: "counter's LATE timer fired, and the row is still stuck with lateAt in the past: its step must set a later lateAt, or leave stuck.",
      attempts: 1,
      retryAt: lateAt! + 60_000,
    },
  ]);
  // Its step was undone, and the other counter kept ticking.
  expect((await counter(stuck))!.state).toEqual({ kind: "stuck", lateAt });
  expect((await counter(other))!.state).toMatchObject({ ticks: 2 });
  // Moved on by hand, its failure is forgotten.
  await t.mutation(finish, { id: stuck });
  expect(await t.mutation(retryFailingTimers, { machine: "counter" })).toBe(1);
  await advanceTime(t, 100);
  expect(await t.query(listFailingTimers, {})).toEqual([]);
  await t.mutation(purge, { id: other });
});
