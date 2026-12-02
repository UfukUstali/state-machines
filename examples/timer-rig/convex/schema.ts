import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// The timer rig: a coffee shop for driving the deadline timers hard on a real
// local backend (ports 3320/3321), not for learning from (examples/coffee is
// that). Its timers are deadlines in their states, found through an index on
// each, and delivered by one Batch Worker loop (machines.ts). Short durations
// (order.ts), so a run takes minutes.

export const orderState = v.union(
  v.object({
    kind: v.literal("waiting"),
    shots: v.number(),
    startBy: v.number(),
  }),
  v.object({
    kind: v.literal("brewing"),
    shots: v.number(),
    barista: v.string(),
    brewedBy: v.number(),
  }),
  v.object({
    kind: v.literal("ready"),
    readyAt: v.number(),
    collectBy: v.number(),
  }),
  v.object({ kind: v.literal("collected"), collectedAt: v.number() }),
  v.object({ kind: v.literal("refunded"), reason: v.string() }),
  v.object({ kind: v.literal("abandoned") }),
);

// A relay, for nesting: its timer's step sends HOP to the next relay by an
// ignore link, which sends it on, to the end of the chain.
export const relayState = v.union(
  v.object({ kind: v.literal("armed"), fireBy: v.number() }),
  v.object({ kind: v.literal("idle") }),
  v.object({ kind: v.literal("fired") }),
  v.object({ kind: v.literal("hopped") }),
);

// Schema validation is off, as in the library's coffee fixture, so a raw seed
// can put rows in `brewing` with no deadline, as a deploy that adds the timer
// meets them (drive.ts, scenario E).
export default defineSchema(
  {
    orders: defineTable({ customer: v.string(), state: orderState })
      .index("by_customer", ["customer"])
      .index("by_state_startBy", ["state.kind", "state.startBy"])
      .index("by_state_brewedBy", ["state.kind", "state.brewedBy"])
      .index("by_state_collectBy", ["state.kind", "state.collectBy"]),
    relays: defineTable({
      name: v.string(),
      // eslint-disable-next-line machines/no-optional-on-machine-tables -- the chain's link, set at creation in every state; the last relay has none.
      next: v.optional(v.id("relays")),
      state: relayState,
    }).index("by_state_fireBy", ["state.kind", "state.fireBy"]),
    // The shop's code's own flaws, which a run breaks and then fixes, as a deploy would.
    bugs: defineTable({ name: v.string(), broken: v.boolean() }),
    // Each order's deadlines as they were set, for lateness: a timer's fact in history, less this.
    deadlines: defineTable({
      order: v.string(),
      event: v.string(),
      dueAt: v.number(),
    }).index("by_order", ["order"]),
  },
  { schemaValidation: false },
);
