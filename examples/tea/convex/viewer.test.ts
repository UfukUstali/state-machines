import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { START_WITHIN_MS } from "./order";
import { advanceTime, initConvexTest } from "./test.setup";

// The viewer's functions, as the page calls them: public, and off until the
// deployment's environment turns them on. On the seed's orders.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function seeded() {
  const t = initConvexTest();
  await t.mutation(internal.seed.seed, {});
  await advanceTime(t, 0);
  const named = async (customer: string) => (await t.run((ctx) => ctx.db.query("orders").collect())).find((row) => row.customer === customer)!._id;
  return { t, named };
}
const codeOf = (promise: Promise<unknown>) => promise.then(() => "ok", (error: unknown) => (error instanceof ConvexError ? (error.data as { code: string }).code : String(error)));

test("every function answers null until MACHINES_VIEWER is 1, and sending is refused until MACHINES_VIEWER_SEND is too", async () => {
  const { t, named } = await seeded();
  const id = await named("Ava");
  expect(await t.query(api.viewer.getOverview, {})).toBeNull();
  expect(await t.query(api.viewer.countRowsByState, { machine: "order" })).toBeNull();
  expect(await t.query(api.viewer.listRows, { table: "orders" })).toBeNull();
  expect(await t.query(api.viewer.findRow, { table: "orders", id })).toBeNull();
  // Sending alone isn't enough: it needs reading on too.
  vi.stubEnv("MACHINES_VIEWER_SEND", "1");
  expect(await codeOf(t.mutation(api.viewer.sendEvent, { machine: "order", id, event: { type: "CANCEL" } }))).toBe("VIEWER_SEND_OFF");
  vi.stubEnv("MACHINES_VIEWER", "1");
  vi.stubEnv("MACHINES_VIEWER_SEND", "");
  expect(await t.query(api.viewer.getOverview, {})).toMatchObject({ send: false, tables: [{ table: "orders", parent: null }] });
  expect(await codeOf(t.mutation(api.viewer.sendEvent, { machine: "order", id, event: { type: "CANCEL" } }))).toBe("VIEWER_SEND_OFF");
  expect((await t.run((ctx) => ctx.db.get("orders", id)))!.state.kind).toBe("waiting");
});

test("the seed's orders, counted; a waiting order's survey, with its live timer; and try it", async () => {
  vi.stubEnv("MACHINES_VIEWER", "1");
  vi.stubEnv("MACHINES_VIEWER_SEND", "1");
  const { t, named } = await seeded();
  expect((await t.query(api.viewer.countRowsByState, { machine: "order" }))!.counts).toEqual({ waiting: 2, steeping: 2, ready: 2, collected: 2, refunded: 2, cold: 1 });
  // Noah has three sugars: one more is allowed, and the survey says so beside his live timer.
  const noah = (await t.query(api.viewer.findRow, { table: "orders", id: await named("Noah") }))!;
  const survey = noah.machines[0].survey!;
  expect(survey).toMatchObject({ kind: "waiting", state: { kind: "waiting", sugars: 3 }, timers: [{ event: "NOBODY_STARTED", dueAt: Date.now() + START_WITHIN_MS }] });
  expect(survey.events.map((event) => [event.event, event.from, event.allowed])).toEqual([
    ["NOBODY_STARTED", "timer", true],
    ["ADD_SUGAR", "customer", true],
    ["START", "staff", "needs_input"],
    ["CANCEL", "customer", true],
  ]);
  // Try it: the operator adds Noah's fourth sugar, then a fifth is refused by the guard.
  expect(await t.mutation(api.viewer.sendEvent, { machine: "order", id: noah.summary.id, event: { type: "ADD_SUGAR" } })).toMatchObject({ status: "done", from: "waiting", to: "waiting" });
  expect(await t.mutation(api.viewer.sendEvent, { machine: "order", id: noah.summary.id, event: { type: "ADD_SUGAR" } })).toMatchObject({
    status: "rejected",
    code: "GUARD_BLOCKED",
    reasons: ["That's already four sugars."],
  });
  expect((await t.query(api.viewer.findRow, { table: "orders", id: noah.summary.id }))!.machines[0].history[0]).toMatchObject({ event: "ADD_SUGAR", by: "operator as customer" });
});

test("the playground's cap: no more orders once MACHINES_VIEWER_MAX_ROWS are there", async () => {
  vi.stubEnv("MACHINES_VIEWER", "1");
  vi.stubEnv("MACHINES_VIEWER_SEND", "1");
  vi.stubEnv("MACHINES_VIEWER_MAX_ROWS", "11");
  const { t } = await seeded();
  expect(await t.mutation(api.viewer.createRow, { machine: "order", fields: { customer: "Sol" }, event: { type: "PLACE" } })).toMatchObject({ status: "rejected", code: "NOT_ALLOWED" });
  vi.stubEnv("MACHINES_VIEWER_MAX_ROWS", "12");
  expect(await t.mutation(api.viewer.createRow, { machine: "order", fields: { customer: "Sol" }, event: { type: "PLACE" } })).toMatchObject({ status: "done", to: "waiting" });
});
