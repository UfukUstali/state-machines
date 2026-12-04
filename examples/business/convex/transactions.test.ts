import { codeOf } from "./test.code";
import { makeFunctionReference } from "convex/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { approval } from "./approval/approval";
import { review } from "./approval/review";
import { payment } from "./order/payment";
import { created, errorOf, listHistoryOf, initConvexTest, orderSetup } from "./test.setup";

// A step runs inside its mutation's transaction. Once it has written
// anything, a failure fails the whole mutation, even if the handler catches
// it. Effects get frozen inputs and no way to run another function.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const caught = makeFunctionReference<"mutation", { orderId: Id<"orders"> }>("writes.fixture:caughtPaymentError");

test("a caught machine error still rolls back stock, state, history and the handler's later writes", async () => {
  const s = await orderSetup();
  const before = await listHistoryOf(s.t, "payment", s.id);
  const original = codeOf(payment).effects.cancelFree;
  vi.spyOn(codeOf(payment).effects, "cancelFree").mockImplementationOnce(async (ctx, args) => {
    await original(ctx, args);
    throw new Error("failure after restocking");
  });
  expect(await errorOf(s.ana.mutation(caught, { orderId: s.id }))).toContain("failure after restocking");
  expect(await s.t.run((ctx) => ctx.db.get("products", s.productId))).toMatchObject({ stock: 4 });
  expect(await s.t.run((ctx) => ctx.db.get("orders", s.id))).toMatchObject({ paymentState: { kind: "awaiting" } });
  expect(await listHistoryOf(s.t, "payment", s.id)).toEqual(before);
  expect(await s.t.run((ctx) => ctx.db.query("notifications").collect())).toEqual([]);
  expect(await s.ana.mutation(caught, { orderId: s.id })).toEqual({ status: "done", from: "awaiting", to: "voided", created: {} });
});

test("catching a failure before a machine step writes lets the handler commit", async () => {
  const s = await orderSetup();
  await s.t.run((ctx) => ctx.db.delete("orders", s.id));
  expect(await s.ana.mutation(caught, { orderId: s.id })).toEqual({ status: "caught" });
  expect(await s.t.run((ctx) => ctx.db.query("notifications").collect())).toMatchObject([{ text: "Caught cancellation failure" }]);
});

test("an effect cannot swallow a failed child's birth and commit half a review round", async () => {
  const t = initConvexTest();
  const owner = t.withIdentity({ subject: "owner" });
  const documentId = await created(owner.mutation(api.approval.approvals.createDocument, { title: "Plan" }));
  vi.spyOn(codeOf(approval).effects, "request").mockImplementationOnce(async (ctx) => {
    await ctx.db.insert("notifications", { to: "operator", text: "Child wrote" });
    throw new Error("Child start bug");
  });
  vi.spyOn(codeOf(review).effects, "submit").mockImplementation(async (_ctx, { id, create }) => {
    try {
      await create(approval, { documentId: id, round: 1, approverId: "ana" }, { type: "REQUEST" });
    } catch {
      // Deliberately broken deployed code. A later successful create satisfies
      // the declaration, so that check alone cannot save this transaction.
    }
    await create(approval, { documentId: id, round: 1, approverId: "ben" }, { type: "REQUEST" });
    return { kind: "in_review", round: 1, submittedAt: Date.now() };
  });
  expect(await errorOf(owner.mutation(api.approval.approvals.submit, { documentId, approvers: ["ana"] }))).not.toBe("no error");
  expect(await t.run((ctx) => ctx.db.get("documents", documentId))).toMatchObject({ state: { kind: "draft" } });
  expect(await t.run((ctx) => ctx.db.query("approvals").collect())).toEqual([]);
  expect(await t.run((ctx) => ctx.db.query("notifications").collect())).toEqual([]);
  expect(await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
});

test("callbacks receive frozen inputs, and mutating a nested order line fails without losing stock", async () => {
  const s = await orderSetup();
  vi.spyOn(codeOf(payment).effects, "cancelFree").mockImplementation(async (_ctx, { row, state, event }) => {
    expect(Object.isFrozen(row)).toBe(true);
    expect(Object.isFrozen(row.lines)).toBe(true);
    expect(Object.isFrozen(row.lines[0])).toBe(true);
    expect(Object.isFrozen(state)).toBe(true);
    expect(Object.isFrozen(event)).toBe(true);
    row.lines[0].quantity++;
    return { kind: "voided", reason: "cancelled", voidedAt: Date.now() };
  });
  expect(await errorOf(s.ana.mutation(api.order.orders.cancel, { orderId: s.id }))).not.toBe("no error");
  expect(await s.t.run((ctx) => ctx.db.get("products", s.productId))).toMatchObject({ stock: 4 });
  expect(await s.t.run((ctx) => ctx.db.get("orders", s.id))).toMatchObject({ lines: [{ quantity: 1 }], paymentState: { kind: "awaiting" } });
});

test("effects have no nested mutation or query runner at runtime", async () => {
  const s = await orderSetup();
  const original = codeOf(payment).effects.cancelFree;
  vi.spyOn(codeOf(payment).effects, "cancelFree").mockImplementation(async (ctx, args) => {
    expect((ctx as unknown as { runMutation?: unknown }).runMutation).toBeUndefined();
    expect((ctx as unknown as { runQuery?: unknown }).runQuery).toBeUndefined();
    return original(ctx, args);
  });
  expect(await s.ana.mutation(api.order.orders.cancel, { orderId: s.id })).toMatchObject({ status: "done" });
});
