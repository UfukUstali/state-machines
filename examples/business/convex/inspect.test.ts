import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { fulfillment } from "./order/fulfillment";
import { payment } from "./order/payment";
import { created, errorOf, initConvexTest, orderSetup } from "./test.setup";

// What `inspect` tells a caller: only its own roles' events, never a row's
// birth event, and nothing at all to someone with no role on the row.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test("every scenario's row inspection hides its birth event", async () => {
  const t = initConvexTest();
  const ana = t.withIdentity({ subject: "ana" });
  const productId = await t.run((ctx) => ctx.db.insert("products", { name: "Mug", price: 12, stock: 5 }));
  const orderId = await created(ana.mutation(api.order.orders.placeOrder, { lines: [{ productId, quantity: 1 }] }));
  const subscriptionId = await created(ana.mutation(api.subscription.subscriptions.subscribe, { plan: "basic" }));
  const documentId = await created(ana.mutation(api.approval.approvals.createDocument, { title: "Budget" }));
  const ticketId = await created(ana.mutation(api.ticket.tickets.open, { subject: "Billing", priority: "normal" }));
  const jobId = await created(ana.mutation(api.job.jobs.enqueue, { prompt: "a cat" }));
  const inspections = [
    ["PLACE", (await ana.query(api.order.orders.nextSteps, { orderId })).payment],
    ["SUBSCRIBE", await ana.query(api.subscription.subscriptions.nextSteps, { subscriptionId })],
    ["CREATE", await ana.query(api.approval.approvals.nextSteps, { documentId })],
    ["OPEN", (await ana.query(api.ticket.tickets.nextSteps, { ticketId })).lifecycle],
    ["ENQUEUE", await ana.query(api.job.jobs.nextSteps, { jobId })],
  ] as const;
  for (const [event, steps] of inspections) expect(steps!.events.map((step) => step.event as string).includes(event), event).toBe(false);
});

test("inspect is null for an unrelated caller and returns no scheduled job state for an allowed caller", async () => {
  const s = await orderSetup();
  expect(await s.t.withIdentity({ subject: "stranger" }).run((ctx) => payment.inspect(ctx, s.id))).toBeNull();
  const inspection = await s.ana.run((ctx) => payment.inspect(ctx, s.id));
  expect(inspection).toMatchObject({ timers: [{ event: "NEVER_PAID" }] });
  expect(inspection!.timers[0]).not.toHaveProperty("jobState");
});

test("inspect validates supplied payloads rather than handing malformed data to guards", async () => {
  const s = await orderSetup();
  expect(
    await errorOf(
      s.t.withIdentity({ subject: "wes", roles: ["warehouse"] }).run((ctx) => fulfillment.inspect(ctx, s.id, [{ type: "SHIP" } as never])),
    ),
  ).toMatchObject({ code: "INVALID_EVENT" });
});
