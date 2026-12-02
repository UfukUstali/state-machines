import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { orderState } from "./states";

// A little tea shop: one table of orders. Each order's state is the union in
// states.ts, and the machine that moves it is order.ts. Its history is in the
// stateMachines component.
export default defineSchema({
  orders: defineTable({
    customer: v.string(),
    // The order machine's state, with its timers' deadlines.
    state: orderState,
  })
    // One index per timer, so the timers' loop finds the orders due without a scan.
    .index("by_state_startBy", ["state.kind", "state.startBy"])
    .index("by_state_steepUntil", ["state.kind", "state.steepUntil"])
    .index("by_state_collectBy", ["state.kind", "state.collectBy"]),
});
