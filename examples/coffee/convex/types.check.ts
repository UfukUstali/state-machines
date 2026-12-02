import type { DataModel, Doc, Id } from "./_generated/dataModel";
import type { MutationCtx as RawMutationCtx } from "./_generated/server";
import type { AppCtx } from "@convex-dev/state-machines";
import { machines } from "./machines";
import { order } from "./order";

// Compile-time checks only: `tsc --noEmit -p convex` type-checks this file
// and nothing runs it (two dots in the name, so Convex doesn't deploy it).
// Each @ts-expect-error must really be an error, or tsc fails.

type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assert = <T extends true>() => undefined as unknown as T;

// The states come from the schema, and only `brewing` has a barista.
assert<Equal<(typeof order)["~types"]["kind"], "waiting" | "brewing" | "ready" | "collected" | "refunded" | "abandoned">>();
assert<Equal<Extract<Doc<"orders">["state"], { barista: unknown }>["kind"], "brewing">>();
// @ts-expect-error a waiting order has its deadline
export const noDeadline: Doc<"orders">["state"] = { kind: "waiting", shots: 1 };

// Each role's events, for an endpoint's args. PLACE only makes an order, so it's a start event.
assert<Equal<(typeof order)["events"]["customer"]["type"], { type: "ADD_SHOT" } | { type: "CANCEL" } | { type: "COLLECT" }>>();
assert<Equal<(typeof order)["events"]["barista"]["type"], { type: "START"; barista: string }>>();
assert<Equal<(typeof order)["startEvents"]["customer"]["type"], { type: "PLACE" }>>();

declare const ctx: AppCtx<DataModel>; // the app's mutation (functions.ts)
declare const rawCtx: RawMutationCtx;
declare const orderId: Id<"orders">;

export async function senders() {
  await order.send(ctx, orderId, { type: "ADD_SHOT" });
  // @ts-expect-error a timer's event comes from its timer
  await order.send(ctx, orderId, { type: "NOBODY_STARTED" });
  // @ts-expect-error START says which barista
  await order.send(ctx, orderId, { type: "START" });
  // @ts-expect-error PLACE makes an order: an existing one doesn't take it
  await order.send(ctx, orderId, { type: "PLACE" });
  // @ts-expect-error the state isn't the caller's to pick
  await order.create(ctx, { customer: "Ava", state: { kind: "collected", collectedAt: 0 } }, { type: "PLACE" });
  // @ts-expect-error the app's mutations can't write an order's state: only an event moves it
  await ctx.db.patch("orders", orderId, { state: { kind: "abandoned" } });
  // The raw builder's can, for a migration or a seed, which then wakes the timers' loop.
  await rawCtx.db.patch("orders", orderId, { state: { kind: "abandoned" } });
  // @ts-expect-error waking the loop is internal code's
  await machines.wakeTimers(ctx);
}
