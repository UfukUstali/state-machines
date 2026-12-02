import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { BREW_MS, COLLECT_WITHIN_MS, MAX_SHOTS, START_WITHIN_MS } from "./order";
import { advance, historyOf, initConvexTest, leap, workerJobs } from "./test.setup";

// The coffee shop on convex-test: a real scheduler, the library's component,
// and the Batch Worker loop that delivers the timers. Fake time, so two
// minutes takes no time at all.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

async function setup() {
  const t = initConvexTest();
  const placed = await t.mutation(api.orders.place, { customer: "Ava" });
  if (placed.status !== "done") throw new Error("Not placed.");
  const id = placed.id;
  const state = async () => (await t.run((ctx) => ctx.db.get("orders", id)))!.state;
  return { t, id, state };
}
const kindsOf = (history: { event: string; to: string; by: string }[]) => history.map(({ event, to, by }) => [event, to, by]);

describe("an order", () => {
  test("nobody starts it: refunded two minutes after it's placed, and not before", async () => {
    const placedAt = Date.now();
    const { t, id, state } = await setup();
    // The library set the deadline from the timer's `after`: place returned none.
    expect(await state()).toEqual({ kind: "waiting", shots: 1, startBy: placedAt + START_WITHIN_MS });
    expect((await t.query(api.orders.nextSteps, { orderId: id }))!.timers).toEqual([{ event: "NOBODY_STARTED", dueAt: placedAt + START_WITHIN_MS }]);
    await advance(t, START_WITHIN_MS - 1_000);
    expect((await state()).kind).toBe("waiting");
    await advance(t, 1_000);
    expect(await state()).toEqual({ kind: "refunded", reason: "Nobody started it." });
    expect(kindsOf(await historyOf(t, id))).toEqual([
      ["PLACE", "waiting", "customer"],
      ["NOBODY_STARTED", "refunded", "timer"],
    ]);
    // Nothing else is due, so the loop has nothing scheduled.
    expect(await workerJobs(t)).toEqual([]);
  });

  test(`a fifth shot is refused with the guard's sentence, and the order keeps its ${MAX_SHOTS}`, async () => {
    const { t, id, state } = await setup();
    for (let shot = 1; shot < MAX_SHOTS; shot++) expect((await t.mutation(api.orders.addShot, { orderId: id })).status).toBe("done");
    expect(await t.mutation(api.orders.addShot, { orderId: id })).toEqual({ status: "rejected", code: "GUARD_BLOCKED", reasons: ["That's already four shots."] });
    expect(await state()).toMatchObject({ kind: "waiting", shots: MAX_SHOTS });
  });

  test("adding a shot keeps its place in the queue: the deadline doesn't move", async () => {
    const { t, id, state } = await setup();
    const before = await state();
    await advance(t, 30_000);
    await t.mutation(api.orders.addShot, { orderId: id });
    expect(await state()).toEqual({ ...before, shots: 2 });
  });

  test("started, brewed three minutes later, then collected", async () => {
    const { t, id, state } = await setup();
    await advance(t, 60_000);
    const startedAt = Date.now();
    expect(await t.mutation(api.orders.start, { orderId: id, barista: "Sam" })).toMatchObject({ status: "done", from: "waiting", to: "brewing" });
    expect(await state()).toEqual({ kind: "brewing", shots: 1, barista: "Sam", brewedBy: startedAt + BREW_MS });
    // The two-minute timer went with the waiting state.
    await advance(t, BREW_MS - 1_000);
    expect((await state()).kind).toBe("brewing");
    await advance(t, 1_000);
    expect(await state()).toEqual({ kind: "ready", readyAt: startedAt + BREW_MS, collectBy: startedAt + BREW_MS + COLLECT_WITHIN_MS });
    expect(await t.mutation(api.orders.collect, { orderId: id })).toMatchObject({ status: "done", to: "collected" });
    expect(kindsOf(await historyOf(t, id))).toEqual([
      ["PLACE", "waiting", "customer"],
      ["START", "brewing", "barista"],
      ["BREWED", "ready", "timer"],
      ["COLLECT", "collected", "customer"],
    ]);
    // The loop sleeps until the deadline it last saw. It wakes then, finds nothing due, and stops.
    await leap(t, COLLECT_WITHIN_MS);
    expect(await workerJobs(t)).toEqual([]);
  });

  test("not collected: poured away fifteen minutes after it's ready", async () => {
    const { t, id, state } = await setup();
    await t.mutation(api.orders.start, { orderId: id, barista: "Sam" });
    await advance(t, BREW_MS);
    const readyAt = Date.now();
    expect((await state()).kind).toBe("ready");
    // A long wait in one leap: the loop sleeps until the deadline, and wakes once.
    await leap(t, COLLECT_WITHIN_MS - 1_000);
    expect((await state()).kind).toBe("ready");
    await advance(t, 1_000);
    expect(await state()).toEqual({ kind: "abandoned" });
    expect((await historyOf(t, id)).at(-1)).toMatchObject({ event: "NOT_COLLECTED", from: "ready", to: "abandoned", by: "timer", at: readyAt + COLLECT_WITHIN_MS });
  });

  test("cancelled while it waits: refunded, and its timer never fires", async () => {
    const { t, id, state } = await setup();
    expect(await t.mutation(api.orders.cancel, { orderId: id })).toMatchObject({ status: "done", from: "waiting", to: "refunded" });
    expect(await state()).toEqual({ kind: "refunded", reason: "Cancelled." });
    await advance(t, START_WITHIN_MS + 1_000);
    expect(kindsOf(await historyOf(t, id))).toEqual([
      ["PLACE", "waiting", "customer"],
      ["CANCEL", "refunded", "customer"],
    ]);
  });

  test("an event its state doesn't take is refused with why, and the order stays put", async () => {
    const { t, id, state } = await setup();
    const result = await t.mutation(api.orders.collect, { orderId: id });
    expect(result).toEqual({ status: "rejected", code: "NOT_ACCEPTED", reasons: [expect.stringContaining("COLLECT")] });
    expect(result.status === "rejected" && result.reasons[0]).toMatch(/waiting/);
    await t.mutation(api.orders.cancel, { orderId: id });
    // A final state takes nothing more.
    expect(await t.mutation(api.orders.addShot, { orderId: id })).toMatchObject({ status: "rejected", code: "NOT_ACCEPTED" });
    expect((await state()).kind).toBe("refunded");
  });

  test("nextSteps says what the order can do now, and why not", async () => {
    const { t, id } = await setup();
    const steps = (await t.query(api.orders.nextSteps, { orderId: id }))!;
    expect(steps.kind).toBe("waiting");
    // START has a payload, the barista's name: it needs one to try.
    expect(steps.events.map(({ event, allowed }) => [event, allowed])).toEqual([
      ["ADD_SHOT", true],
      ["CANCEL", true],
      ["COLLECT", false],
      ["START", "needs_input"],
    ]);
  });
});

describe("the timers' loop", () => {
  test("with no order waiting on a deadline, nothing is scheduled at all", async () => {
    const t = initConvexTest();
    expect(await workerJobs(t)).toEqual([]);
    const placed = await t.mutation(api.orders.place, { customer: "Ava" });
    expect((await workerJobs(t)).length).toBeGreaterThan(0);
    await t.mutation(api.orders.cancel, { orderId: (placed as { id: Id<"orders"> }).id });
    await advance(t, START_WITHIN_MS + 1_000);
    expect(await workerJobs(t)).toEqual([]);
  });

  test("the seed puts orders in every state, and wakes the loop for the deadlines it wrote", async () => {
    const t = initConvexTest();
    await t.mutation(internal.seed.seed, {});
    await advance(t, 0);
    const counts = async () =>
      (await t.run((ctx) => ctx.db.query("orders").collect())).reduce<Record<string, number>>((all, row) => ({ ...all, [row.state.kind]: (all[row.state.kind] ?? 0) + 1 }), {});
    expect(await counts()).toEqual({ waiting: 2, brewing: 2, ready: 2, collected: 2, refunded: 2, abandoned: 1 });
    // The two ready orders were written straight in: the loop finds them anyway.
    await leap(t, COLLECT_WITHIN_MS);
    expect(await counts()).toEqual({ refunded: 4, ready: 2, collected: 2, abandoned: 3 });
    // The two that were brewing went on the counter at three minutes: fifteen more, and they're gone too.
    await leap(t, COLLECT_WITHIN_MS);
    expect(await counts()).toEqual({ refunded: 4, collected: 2, abandoned: 5 });
    expect(await workerJobs(t)).toEqual([]);
  });

  test("reset purges every order, and with them every deadline", async () => {
    const t = initConvexTest();
    await t.mutation(internal.seed.seed, {});
    await t.mutation(internal.seed.reset, {});
    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toEqual([]);
    await advance(t, START_WITHIN_MS + 1_000);
    expect(await workerJobs(t)).toEqual([]);
  });
});
