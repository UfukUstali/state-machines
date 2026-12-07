import { convexTest } from "convex-test";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { machines } from "./machines";
import { probeSchema } from "./timerProbe.fixture";
import { errorOf, listHistoryOf, modules, orderSetup, withComponent } from "./test.setup";

// Server events and operator handlers. Both need the ctx of the catalog's
// internalMutation, however a public mutation reaches them. Pruning history
// is bounded, and leaves the app's own tables alone.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const publicServer = makeFunctionReference<"mutation", { orderId: Id<"orders"> }>("writes.fixture:publicServer");
const internalPlace = makeFunctionReference<"mutation", { customerId: string; productId: Id<"products"> }>("writes.fixture:internalPlace");

test("the internal brand survives destructuring and never bypasses the customer's birth role", async () => {
  const s = await orderSetup();
  expect(await errorOf(s.ana.mutation(publicServer, { orderId: s.id }))).toMatchObject({ code: "INTERNAL_ONLY" });
  expect(await errorOf(s.t.mutation(internalPlace, { customerId: "ana", productId: s.productId }))).toMatchObject({ code: "NOT_ALLOWED" });
  expect(await s.ana.mutation(internalPlace, { customerId: "ana", productId: s.productId })).toMatchObject({ from: "start", to: "awaiting" });
  expect(await s.t.run((ctx) => ctx.db.get("products", s.productId))).toMatchObject({ stock: 3 });
});

test("server start events also require the internal brand", async () => {
  const t = withComponent(convexTest(probeSchema, modules));
  const publicCreate = makeFunctionReference<"mutation", Record<string, never>>("timerProbe.fixture:publicCreate");
  const create = makeFunctionReference<"mutation", Record<string, never>, { id: string; from: "start"; to: string }>("timerProbe.fixture:create");
  const purge = makeFunctionReference<"mutation", { id: string }>("timerProbe.fixture:purge");
  expect(await errorOf(t.mutation(publicCreate, {}))).toMatchObject({ code: "INTERNAL_ONLY" });
  expect(await t.run((ctx) => ctx.db.query("counters").collect())).toEqual([]);
  const { id } = await t.mutation(create, {});
  await t.mutation(purge, { id });
});

test("all operator handlers reject an unbranded caller at runtime", async () => {
  const s = await orderSetup();
  for (const call of [
    () => s.t.run((ctx) => machines.listFailingTimers(ctx as never)),
    () => s.t.run((ctx) => machines.retryFailingTimers(ctx as never, { machine: "payment" })),
    () => s.t.run((ctx) => machines.wakeTimerLoop(ctx as never)),
    () => s.t.run((ctx) => machines.findDueTimers(ctx as never, {} as never)),
    () => s.t.run((ctx) => machines.deliverDueTimers(ctx as never, { items: [], stale: [] })),
    () => s.t.run((ctx) => machines.pruneHistory(ctx as never, { before: Date.now() })),
    () => s.t.run((ctx) => machines.deliverEvent(ctx as never, { machine: "payment", id: s.id, event: "NEVER_PAID", dueAt: Date.now() })),
  ])
    expect(await errorOf(call())).toMatchObject({ code: "INTERNAL_ONLY" });
});

test("bounded history pruning leaves the independent provider inbox intact", async () => {
  const s = await orderSetup();
  await s.t.mutation(internal.order.orders.providerEvent, { orderId: s.id, eventId: "auth", event: { type: "AUTHORISED", authorisationId: "a1" } });
  // More than a batch: pruning must stay bounded and tell the operator to continue.
  const fact = { machine: "payment", subject: s.id, kind: "step" as const, event: "PROBE", from: "awaiting", to: "awaiting", by: "server", reasons: [] };
  await s.t.run((ctx) => ctx.runMutation(components.stateMachines.lib.record, { facts: Array.from({ length: 501 }, () => fact) }));
  const before = Date.now() + 1_000;
  const pruned = await s.t.mutation(internal.machines.pruneHistory, { before });
  expect(pruned).toEqual({ deleted: 500, more: true });
  expect(await s.t.mutation(internal.machines.pruneHistory, { before })).toEqual({ deleted: 4, more: false });
  expect(await listHistoryOf(s.t, "payment", s.id)).toEqual([]);
  expect(await s.t.run((ctx) => ctx.db.query("providerEvents").collect())).toHaveLength(1);
  expect(
    await s.t.mutation(internal.order.orders.providerEvent, { orderId: s.id, eventId: "auth", event: { type: "AUTHORISED", authorisationId: "a1" } }),
  ).toEqual({ status: "duplicate" });
});
