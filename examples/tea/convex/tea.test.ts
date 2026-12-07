import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { COLLECT_WITHIN_MS, MAX_SUGARS, START_WITHIN_MS, STEEP_MS } from "./order";
import { advanceTime, listHistoryOf, initConvexTest, leapTime, listWorkerJobs } from "./test.setup";

// The tea shop on convex-test: a real scheduler, and the library's component
// with the Batch Worker loop that delivers the timers. Fake time, so two
// minutes takes no time at all.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function errorDataOf(promise: Promise<unknown>) {
  try {
    await promise;
    return "ok";
  } catch (caught) {
    return caught instanceof ConvexError ? caught.data : String(caught);
  }
}

async function setup() {
  const t = initConvexTest();
  const { id } = await t.mutation(api.orders.place, { customer: "Ava" });
  const state = async () => (await t.run((ctx) => ctx.db.get("orders", id)))!.state;
  return { t, id, state };
}
const kindsOf = (history: { event: string; to: string; by: string }[]) => history.map(({ event, to, by }) => [event, to, by]);

describe("an order", () => {
  test("nobody starts it: refunded two minutes after it's placed, and not before", async () => {
    const placedAt = Date.now();
    const { t, id, state } = await setup();
    // The library set the deadline from the timer's `after`: place returned none.
    expect(await state()).toEqual({ kind: "waiting", sugars: 0, startBy: placedAt + START_WITHIN_MS });
    expect((await t.query(api.orders.nextSteps, { orderId: id }))!.timers).toEqual([{ event: "NOBODY_STARTED", dueAt: placedAt + START_WITHIN_MS }]);
    await advanceTime(t, START_WITHIN_MS - 1_000);
    expect((await state()).kind).toBe("waiting");
    await advanceTime(t, 1_000);
    expect(await state()).toEqual({ kind: "refunded", reason: "Nobody started it." });
    expect(kindsOf(await listHistoryOf(t, id))).toEqual([
      ["PLACE", "waiting", "customer"],
      ["NOBODY_STARTED", "refunded", "timer"],
    ]);
    // Nothing else is due, so the loop has nothing scheduled.
    expect(await listWorkerJobs(t)).toEqual([]);
  });

  test(`a fifth sugar is refused with the guard's sentence, and the order keeps its ${MAX_SUGARS}`, async () => {
    const { t, id, state } = await setup();
    for (let sugar = 0; sugar < MAX_SUGARS; sugar++) expect(await t.mutation(api.orders.addSugar, { orderId: id })).toMatchObject({ from: "waiting", to: "waiting" });
    expect(await errorDataOf(t.mutation(api.orders.addSugar, { orderId: id }))).toEqual({ code: "GUARD_BLOCKED", message: "That's already four sugars.", reasons: ["That's already four sugars."] });
    expect(await state()).toMatchObject({ kind: "waiting", sugars: MAX_SUGARS });
  });

  test("adding a sugar keeps its place in the queue: the deadline doesn't move", async () => {
    const { t, id, state } = await setup();
    const before = await state();
    await advanceTime(t, 30_000);
    await t.mutation(api.orders.addSugar, { orderId: id });
    expect(await state()).toEqual({ ...before, sugars: 1 });
  });

  test("started, steeped three minutes later, then collected", async () => {
    const { t, id, state } = await setup();
    await advanceTime(t, 60_000);
    const startedAt = Date.now();
    expect(await t.mutation(api.orders.start, { orderId: id, madeBy: "Sam" })).toMatchObject({ from: "waiting", to: "steeping" });
    expect(await state()).toEqual({ kind: "steeping", sugars: 0, madeBy: "Sam", steepUntil: startedAt + STEEP_MS });
    // The two-minute timer went with the waiting state.
    await advanceTime(t, STEEP_MS - 1_000);
    expect((await state()).kind).toBe("steeping");
    await advanceTime(t, 1_000);
    expect(await state()).toEqual({ kind: "ready", readyAt: startedAt + STEEP_MS, collectBy: startedAt + STEEP_MS + COLLECT_WITHIN_MS });
    expect(await t.mutation(api.orders.collect, { orderId: id })).toMatchObject({ to: "collected" });
    expect(kindsOf(await listHistoryOf(t, id))).toEqual([
      ["PLACE", "waiting", "customer"],
      ["START", "steeping", "staff"],
      ["STEEPED", "ready", "timer"],
      ["COLLECT", "collected", "customer"],
    ]);
    // The loop sleeps until the deadline it last saw. It wakes then, finds nothing due, and stops.
    await leapTime(t, COLLECT_WITHIN_MS);
    expect(await listWorkerJobs(t)).toEqual([]);
  });

  test("not collected: gone cold fifteen minutes after it's ready", async () => {
    const { t, id, state } = await setup();
    await t.mutation(api.orders.start, { orderId: id, madeBy: "Sam" });
    await advanceTime(t, STEEP_MS);
    const readyAt = Date.now();
    expect((await state()).kind).toBe("ready");
    // A long wait in one leap: the loop sleeps until the deadline, and wakes once.
    await leapTime(t, COLLECT_WITHIN_MS - 1_000);
    expect((await state()).kind).toBe("ready");
    await advanceTime(t, 1_000);
    expect(await state()).toEqual({ kind: "cold" });
    expect((await listHistoryOf(t, id)).at(-1)).toMatchObject({ event: "WENT_COLD", from: "ready", to: "cold", by: "timer", at: readyAt + COLLECT_WITHIN_MS });
  });

  test("cancelled while it waits: refunded, and its timer never fires", async () => {
    const { t, id, state } = await setup();
    expect(await t.mutation(api.orders.cancel, { orderId: id })).toMatchObject({ from: "waiting", to: "refunded" });
    expect(await state()).toEqual({ kind: "refunded", reason: "Cancelled." });
    await advanceTime(t, START_WITHIN_MS + 1_000);
    expect(kindsOf(await listHistoryOf(t, id))).toEqual([
      ["PLACE", "waiting", "customer"],
      ["CANCEL", "refunded", "customer"],
    ]);
  });

  test("an event its state doesn't take is refused with why, and the order stays put", async () => {
    const { t, id, state } = await setup();
    const refused = (await errorDataOf(t.mutation(api.orders.collect, { orderId: id }))) as { code: string; message: string; reasons: string[] };
    expect(refused).toEqual({ code: "NOT_ACCEPTED", message: expect.stringContaining("COLLECT"), reasons: [expect.stringContaining("COLLECT")] });
    expect(refused.reasons[0]).toMatch(/waiting/);
    await t.mutation(api.orders.cancel, { orderId: id });
    // A final state takes nothing more.
    expect(await errorDataOf(t.mutation(api.orders.addSugar, { orderId: id }))).toMatchObject({ code: "NOT_ACCEPTED" });
    expect((await state()).kind).toBe("refunded");
  });

  test("nextSteps says what the order can do now, and why not", async () => {
    const { t, id } = await setup();
    const steps = (await t.query(api.orders.nextSteps, { orderId: id }))!;
    expect(steps.kind).toBe("waiting");
    // START has a payload, who made it: it needs one to try.
    expect(steps.events.map(({ event, allowed }) => [event, allowed])).toEqual([
      ["ADD_SUGAR", true],
      ["CANCEL", true],
      ["COLLECT", false],
      ["START", "needs_input"],
    ]);
  });
});

describe("the timers' loop", () => {
  test("with no order waiting on a deadline, nothing is scheduled at all", async () => {
    const t = initConvexTest();
    expect(await listWorkerJobs(t)).toEqual([]);
    const placed = await t.mutation(api.orders.place, { customer: "Ava" });
    expect((await listWorkerJobs(t)).length).toBeGreaterThan(0);
    await t.mutation(api.orders.cancel, { orderId: placed.id });
    await advanceTime(t, START_WITHIN_MS + 1_000);
    expect(await listWorkerJobs(t)).toEqual([]);
  });

  test("the seed puts orders in every state, and wakes the loop for the deadlines it wrote", async () => {
    const t = initConvexTest();
    await t.mutation(internal.seed.seed, {});
    await advanceTime(t, 0);
    const counts = async () =>
      (await t.run((ctx) => ctx.db.query("orders").collect())).reduce<Record<string, number>>((all, row) => ({ ...all, [row.state.kind]: (all[row.state.kind] ?? 0) + 1 }), {});
    expect(await counts()).toEqual({ waiting: 2, steeping: 2, ready: 2, collected: 2, refunded: 2, cold: 1 });
    // The two ready orders were written straight in: the loop finds them anyway.
    await leapTime(t, COLLECT_WITHIN_MS);
    expect(await counts()).toEqual({ refunded: 4, ready: 2, collected: 2, cold: 3 });
    // The two that were steeping went on the counter at three minutes: fifteen more, and they're cold too.
    await leapTime(t, COLLECT_WITHIN_MS);
    expect(await counts()).toEqual({ refunded: 4, collected: 2, cold: 5 });
    expect(await listWorkerJobs(t)).toEqual([]);
  });

  test("reset purges every order, and with them every deadline", async () => {
    const t = initConvexTest();
    await t.mutation(internal.seed.seed, {});
    await t.mutation(internal.seed.reset, {});
    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toEqual([]);
    await advanceTime(t, START_WITHIN_MS + 1_000);
    expect(await listWorkerJobs(t)).toEqual([]);
  });
});
