import { v } from "convex/values";

// An order's states, as a plain Convex validator. schema.ts puts the union on
// the orders table's `state` field, and the machine (order.ts) holds only the
// rules. One member per state, tagged with `kind`, with that state's own data,
// so a `brewing` order always has its barista, and a `refunded` one its reason.
//
// The three timers are deadlines in their states: `startBy`, `brewedBy` and
// `collectBy`. The library sets each on entering its state, and the timers'
// loop finds the orders due through an index on each (schema.ts).
export const orderState = v.union(
  // Paid for, and in the queue. Nobody started it by `startBy`: refunded.
  v.object({ kind: v.literal("waiting"), shots: v.number(), startBy: v.number() }),
  // A barista is making it, and it's ready at `brewedBy`.
  v.object({
    kind: v.literal("brewing"), shots: v.number(), barista: v.string(), brewedBy: v.number(),
  }),
  // On the counter. Nobody collected it by `collectBy`: poured away.
  v.object({ kind: v.literal("ready"), readyAt: v.number(), collectBy: v.number() }),
  v.object({ kind: v.literal("collected"), collectedAt: v.number() }),
  v.object({ kind: v.literal("refunded"), reason: v.string() }),
  v.object({ kind: v.literal("abandoned") }),
);
