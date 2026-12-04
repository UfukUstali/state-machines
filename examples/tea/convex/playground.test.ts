import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { STEEP_MS } from "./order";
import { advanceTime, listHistoryOf, initConvexTest, listWorkerJobs } from "./test.setup";

// The docs site's playground buttons (playground.ts), on the seed's eleven
// orders: Ava and Noah waiting, Mia and Leo steeping, Zoe and Omar ready
// (Zoe the longer), Ivy and Ben collected, Ruby and Kai refunded, Ella cold.

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("DEMO_RESET", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function seeded() {
  const t = initConvexTest();
  await t.mutation(internal.seed.seed, {});
  await advanceTime(t, 0);
  const all = async () => await t.run((ctx) => ctx.db.query("orders").collect());
  const named = async (customer: string) => (await all()).find((row) => row.customer === customer);
  const kindOf = async (customer: string) => (await named(customer))?.state.kind;
  const counts = async () => (await all()).reduce<Record<string, number>>((each, row) => ({ ...each, [row.state.kind]: (each[row.state.kind] ?? 0) + 1 }), {});
  return { t, all, named, kindOf, counts };
}

test("with DEMO_RESET off, every button does nothing and says so", async () => {
  vi.stubEnv("DEMO_RESET", "");
  const { t, all, named } = await seeded();
  const before = await all();
  const ava = (await named("Ava"))!._id;
  const off = { ok: false, said: "This deployment isn't a playground, so its buttons do nothing here." };
  expect(await t.mutation(api.playground.place, {})).toEqual(off);
  expect(await t.mutation(api.playground.nextMove, {})).toEqual(off);
  expect(await t.mutation(api.playground.skipWait, {})).toEqual(off);
  expect(await t.mutation(api.playground.skipWait, { orderId: ava })).toEqual(off);
  expect(await t.mutation(api.playground.remove, { orderId: ava })).toEqual(off);
  expect(await t.mutation(api.playground.clearFinished, {})).toEqual(off);
  expect(await t.mutation(api.playground.startAgain, {})).toEqual(off);
  await advanceTime(t, 1_000);
  expect(await all()).toEqual(before);
});

describe("place", () => {
  test("a made-up customer, the first whose name isn't in use", async () => {
    const { t, named } = await seeded();
    const tess = await t.mutation(api.playground.place, {});
    expect(tess).toEqual({ ok: true, said: "Placed an order for Tess.", orderId: expect.any(String) });
    expect(await named("Tess")).toMatchObject({ _id: tess.orderId, state: { kind: "waiting", sugars: 0 } });
    expect(await t.mutation(api.playground.place, {})).toMatchObject({ ok: true, said: "Placed an order for Finn." });
    // Tess's order removed, her name is free again.
    await t.mutation(api.playground.remove, { orderId: tess.orderId! });
    expect(await t.mutation(api.playground.place, {})).toMatchObject({ said: "Placed an order for Tess." });
  });

  test("a full shop makes room by removing its oldest finished order", async () => {
    vi.stubEnv("MACHINES_VIEWER_MAX_ROWS", "11");
    const { t, all, named } = await seeded();
    // Ruby was cancelled through the machine, before the finished orders the seed writes straight in.
    expect(await t.mutation(api.playground.place, {})).toMatchObject({ ok: true, said: "Placed an order for Tess, after clearing Ruby's refunded order to make room." });
    expect(await all()).toHaveLength(11);
    expect(await named("Ruby")).toBeUndefined();
    expect(await t.mutation(api.playground.place, {})).toMatchObject({ said: "Placed an order for Finn, after clearing Ivy's collected order to make room." });
  });

  test("a full shop with nothing finished refuses, with why", async () => {
    vi.stubEnv("MACHINES_VIEWER_MAX_ROWS", "2");
    const t = initConvexTest();
    await t.mutation(api.playground.place, {});
    await t.mutation(api.playground.place, {});
    expect(await t.mutation(api.playground.place, {})).toEqual({ ok: false, said: "The shop is full at 2 orders, and none are finished to make room. Remove one first." });
    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toHaveLength(2);
  });
});

test("next move: collects the order ready longest, then starts the one waiting longest, then places one", async () => {
  const { t, kindOf, named } = await seeded();
  const moves: string[] = [];
  for (let move = 0; move < 5; move++) moves.push((await t.mutation(api.playground.nextMove, {})).said);
  expect(moves).toEqual([
    "Zoe collected their tea.",
    "Omar collected their tea.",
    // Two are steeping already, so the third of the staff starts Ava's, then the first Noah's.
    "Jo started Ava's tea.",
    "Sam started Noah's tea.",
    "Placed an order for Tess.",
  ]);
  expect([await kindOf("Zoe"), await kindOf("Ava"), await kindOf("Tess")]).toEqual(["collected", "steeping", "waiting"]);
  expect((await named("Ava"))!.state).toMatchObject({ madeBy: "Jo" });
  // Each move is the machine's own event, sent as its role.
  expect((await listHistoryOf(t, (await named("Zoe"))!._id)).at(-1)).toMatchObject({ event: "COLLECT", by: "customer" });
  expect((await listHistoryOf(t, (await named("Ava"))!._id)).at(-1)).toMatchObject({ event: "START", by: "staff" });
});

describe("skip a wait", () => {
  test("the soonest deadline is brought to now, and its timer fires through the loop", async () => {
    const { t, kindOf } = await seeded();
    // Ava and Noah would be refunded in two minutes: the soonest, and Ava first.
    expect(await t.mutation(api.playground.skipWait, {})).toMatchObject({ ok: true, said: "Skipped Ava's wait to be started: nobody started it, so it's refunded in a moment." });
    expect(await kindOf("Ava")).toBe("waiting");
    await advanceTime(t, 1_000);
    expect(await kindOf("Ava")).toBe("refunded");
    expect(await kindOf("Noah")).toBe("waiting");
  });

  test("a given order's: a steeping one goes on the counter, by its timer, with a fresh deadline to collect it", async () => {
    const { t, named, kindOf } = await seeded();
    const mia = (await named("Mia"))!._id;
    expect(await t.mutation(api.playground.skipWait, { orderId: mia })).toEqual({ ok: true, said: "Skipped Mia's steeping: it goes on the counter in a moment.", orderId: mia });
    await advanceTime(t, 1_000);
    expect(await kindOf("Mia")).toBe("ready");
    expect((await listHistoryOf(t, mia)).at(-1)).toMatchObject({ event: "STEEPED", from: "steeping", to: "ready", by: "timer" });
    // Leo's steeping wasn't touched.
    expect(await kindOf("Leo")).toBe("steeping");
    await advanceTime(t, STEEP_MS);
    expect(await kindOf("Leo")).toBe("ready");
    // Then Mia's fifteen minutes on the counter, skipped too: cold.
    expect(await t.mutation(api.playground.skipWait, { orderId: mia })).toMatchObject({ said: "Skipped Mia's wait on the counter: it goes cold in a moment." });
    await advanceTime(t, 1_000);
    expect(await kindOf("Mia")).toBe("cold");
  });

  test("refuses an order with no wait, one that's gone, and a shop with nothing waiting", async () => {
    const { t, named } = await seeded();
    expect(await t.mutation(api.playground.skipWait, { orderId: (await named("Ivy"))!._id })).toEqual({ ok: false, said: "Ivy's order is collected: it has no wait to skip." });
    expect(await t.mutation(api.playground.skipWait, { orderId: "not-an-id" })).toEqual({ ok: false, said: "That order isn't there any more." });
    const empty = initConvexTest();
    expect(await empty.mutation(api.playground.skipWait, {})).toEqual({ ok: false, said: "No order is waiting on a timer." });
  });
});

test("remove: one order, whatever its state, through the machine's purge, its deadline with it", async () => {
  const { t, named, all } = await seeded();
  const ava = (await named("Ava"))!._id;
  expect(await t.mutation(api.playground.remove, { orderId: ava })).toEqual({ ok: true, said: "Removed Ava's order." });
  expect(await named("Ava")).toBeUndefined();
  expect((await listHistoryOf(t, ava)).at(-1)).toMatchObject({ kind: "purged", from: "waiting" });
  expect(await t.mutation(api.playground.remove, { orderId: ava })).toEqual({ ok: false, said: "That order isn't there any more." });
  expect(await all()).toHaveLength(10);
});

test("clear finished: the collected, refunded and cold orders go, the rest stay", async () => {
  const { t, counts } = await seeded();
  expect(await t.mutation(api.playground.clearFinished, {})).toEqual({ ok: true, said: "Cleared 5 finished orders." });
  expect(await counts()).toEqual({ waiting: 2, steeping: 2, ready: 2 });
  expect(await t.mutation(api.playground.clearFinished, {})).toEqual({ ok: false, said: "No orders are finished yet, so there's nothing to clear." });
});

test("start again: every order removed, then the seed's, as the hourly refresh does", async () => {
  const { t, counts, named } = await seeded();
  await t.mutation(api.playground.place, {});
  await t.mutation(api.playground.clearFinished, {});
  expect(await t.mutation(api.playground.startAgain, {})).toEqual({ ok: true, said: "Started the shop again with 11 orders." });
  await advanceTime(t, 0);
  expect(await counts()).toEqual({ waiting: 2, steeping: 2, ready: 2, collected: 2, refunded: 2, cold: 1 });
  expect(await named("Tess")).toBeUndefined();
  // Its deadlines are the seed's own: the loop is watching them.
  expect((await listWorkerJobs(t)).length).toBeGreaterThan(0);
});
