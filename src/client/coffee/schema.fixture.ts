import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

// A coffee shop's tables, for the deadline timers' tests (coffee.test.ts):
// each timer is a deadline field in its state, found through an index, with
// no timer field beside it. Two dots in the name, so none of this deploys.

export const orderState = v.union(
  v.object({ kind: v.literal("waiting"), shots: v.number(), startBy: v.number() }),
  v.object({ kind: v.literal("brewing"), shots: v.number(), barista: v.string(), brewedBy: v.number() }),
  v.object({ kind: v.literal("ready"), readyAt: v.number(), collectBy: v.number() }),
  v.object({ kind: v.literal("collected"), collectedAt: v.number() }),
  v.object({ kind: v.literal("refunded"), reason: v.string() }),
  v.object({ kind: v.literal("abandoned") }),
);

// A grinder that stays on and checks itself every so often: a repeating timer.
export const grinderState = v.union(v.object({ kind: v.literal("on"), checks: v.number(), checkBy: v.number() }), v.object({ kind: v.literal("off") }));

// A till that counts its cash: `at` only, so its effect owns the deadline.
export const tillState = v.union(v.object({ kind: v.literal("open"), counts: v.number(), countBy: v.number() }), v.object({ kind: v.literal("closed") }));

// A jug of milk, steamed and then left to rest: DONE is a timer in both states, at the same field.
export const jugState = v.union(
  v.object({ kind: v.literal("steaming"), doneBy: v.number() }),
  v.object({ kind: v.literal("resting"), doneBy: v.number() }),
  v.object({ kind: v.literal("cold") }),
);

// A relay in a chain, for timers under links: the next one is set at creation.
export const relayState = v.union(v.object({ kind: v.literal("armed"), fireBy: v.number() }), v.object({ kind: v.literal("idle") }), v.object({ kind: v.literal("fired") }), v.object({ kind: v.literal("hopped") }));

// Schema validation is off so a test can put rows in a state as they were before its timer
// existed, with no deadline yet, as a deploy that adds one meets them. The library still checks
// each state it reads and writes against the union.
export default defineSchema(
  {
    orders: defineTable({ customer: v.string(), state: orderState })
      .index("by_state_startBy", ["state.kind", "state.startBy"])
      .index("by_state_brewedBy", ["state.kind", "state.brewedBy"])
      .index("by_state_collectBy", ["state.kind", "state.collectBy"]),
    grinders: defineTable({ name: v.string(), state: grinderState }).index("by_state_checkBy", ["state.kind", "state.checkBy"]),
    tills: defineTable({ name: v.string(), state: tillState }).index("by_state_countBy", ["state.kind", "state.countBy"]),
    jugs: defineTable({ name: v.string(), state: jugState }).index("by_state_doneBy", ["state.kind", "state.doneBy"]),
    relays: defineTable({
      name: v.string(),
      // The chain's link, set at creation; the last relay has none.
      next: v.optional(v.id("relays")),
      state: relayState,
    }).index("by_state_fireBy", ["state.kind", "state.fireBy"]),
    // The shop's code's own flaws, which a test breaks and then fixes, as a deploy would.
    bugs: defineTable({ name: v.string(), broken: v.boolean() }),
  },
  { schemaValidation: false },
);
