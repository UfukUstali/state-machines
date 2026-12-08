import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { machines, probe, tester } from "./fixtures/machines.fixture.js";
import { advanceTime, components, getInternalCtx, initFixtureTest, listHistoryOf, runAsInternal } from "./setup.test.js";

// The helpers in ../test.ts.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const DAY = 24 * 60 * 60 * 1000;

// Scheduled jobs as convex-test runs them: a setTimeout that starts an async function.
function scheduler() {
  const running = new Set<Promise<void>>();
  const t = {
    drains: 0,
    async finishInProgressScheduledFunctions() {
      t.drains++;
      while (running.size) await Promise.all(running);
    },
  };
  const runAfter = (ms: number, job: () => void) =>
    setTimeout(() => {
      const done: Promise<void> = Promise.resolve().then(job).finally(() => running.delete(done));
      running.add(done);
    }, ms);
  return { t, runAfter };
}

describe("advanceTime", () => {
  test("a long wait costs a drain per due job, not one per 50 ms", async () => {
    const { t, runAfter } = scheduler();
    const start = Date.now();
    const ran: number[] = [];
    runAfter(DAY, () => {
      ran.push(Date.now() - start);
      runAfter(DAY, () => ran.push(Date.now() - start));
    });
    await advanceTime(t, 30 * DAY);
    expect(ran).toEqual([DAY, 2 * DAY]);
    expect(Date.now() - start).toBe(30 * DAY);
    expect(t.drains).toBeLessThan(10);
  });

  test("a chain of immediate jobs due at the last instant all run", async () => {
    const { t, runAfter } = scheduler();
    let hops = 0;
    const hop = () => {
      if (++hops < 10) runAfter(0, hop);
    };
    runAfter(1_000, hop);
    await advanceTime(t, 1_000);
    expect(hops).toBe(10);
  });

  test("a job due later stays pending", async () => {
    const { t, runAfter } = scheduler();
    let ran = false;
    runAfter(1_001, () => (ran = true));
    await advanceTime(t, 1_000);
    expect(ran).toBe(false);
    await advanceTime(t, 1);
    expect(ran).toBe(true);
  });

  test("jobs that keep scheduling each other with no delay are an error, not a hang", async () => {
    const { t, runAfter } = scheduler();
    const again = () => void runAfter(0, again);
    again();
    await expect(advanceTime(t, 1_000)).rejects.toThrow("no delay");
  });
});

test("listHistoryOf returns every entry, past one page of 1000", async () => {
  const t = initFixtureTest();
  const facts = Array.from({ length: 1001 }, (_, i) => ({
    machine: "job",
    subject: "long",
    kind: "step" as const,
    event: `E${i}`,
    from: "a",
    to: "b",
    by: "server",
    reasons: [],
  }));
  await t.run(async (ctx) => {
    await ctx.runMutation(components.stateMachines.lib.record, { facts });
  });
  const entries = await listHistoryOf(t, "job", "long");
  expect(entries).toHaveLength(1001);
  expect(entries.at(-1)).toMatchObject({ event: "E1000" });
});

// What the comment on getInternalCtx says: only runAsInternal runs the builder's check after the send.
test("a send that failed half done, and was caught, commits under getInternalCtx and not under runAsInternal", async () => {
  const t = initFixtureTest();
  const make = async (name: string) => (await t.run((ctx) => tester.create(ctx, { name }, { type: "MAKE", dueAt: Date.now() + 60_000 }))).id;
  const [a, b] = [await make("a"), await make("b")];
  // PUSH saves a's step, then its rollback link to b throws.
  vi.spyOn(probe, "targets").mockReturnValue([b]);
  vi.spyOn(probe, "echo").mockRejectedValue(new Error("The echo broke."));
  const count = () => t.run(async (ctx) => ((await ctx.db.get("testers", a))!.state as { n: number }).n);

  await expect(
    t.run((ctx) => runAsInternal(machines, ctx, async (inner) => void (await tester.send(inner, a, { type: "PUSH" }).catch(() => {})))),
  ).rejects.toThrow("The echo broke.");
  expect(await count()).toBe(0);

  await t.run(async (ctx) => {
    await tester.send(await getInternalCtx(machines, ctx), a, { type: "PUSH" }).catch(() => {});
  });
  expect(await count()).toBe(1);
});
