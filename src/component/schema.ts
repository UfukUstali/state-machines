import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/** One fact about a machine's row, as the library records it. */
export const fact = {
  machine: v.string(),
  subject: v.string(), // the row's ID
  // "step": an event moved the row, or kept it.
  // "refused": not written by the library. A timer's event its state refuses
  // fails its delivery (TIMER_REFUSED), and the failures table records that.
  // "ignored": the step's `ignore` links whose receivers refused, and why.
  // "purged": purge() deleted the row.
  kind: v.union(v.literal("step"), v.literal("refused"), v.literal("ignored"), v.literal("purged")),
  event: v.string(), // "" for a purge
  from: v.string(), // "start" for a birth
  to: v.string(), // "" for a purge
  by: v.string(), // a role, "server", "timer", or "<machine>:<id>" for a link
  reasons: v.array(v.string()),
};

/** A fact as `list` returns it: `at` is when it was recorded. */
export const entry = v.object({
  kind: fact.kind,
  event: fact.event,
  from: fact.from,
  to: fact.to,
  by: fact.by,
  reasons: fact.reasons,
  at: v.number(),
});

/**
 * A timer whose delivery threw, while it still does: the row stays overdue
 * in its state, and the loop tries it again at `retryAt`. One per row, state
 * and timer, deleted when a delivery gets through or the row moves on.
 */
export const failure = {
  machine: v.string(),
  subject: v.string(), // the row's ID
  state: v.string(), // the state the deadline is in: one event can be a timer in two
  event: v.string(), // the timer's
  dueAt: v.number(), // the deadline it failed at: a row whose deadline moved is no longer this failure
  error: v.string(), // what the delivery threw, its last time
  attempts: v.number(),
  retryAt: v.number(),
};

/** The name the timers' loop has in this component's Batch Worker. */
export const TIMER_WORKER = "stateMachines:timers";

// One row per fact, written when it happens, so _creationTime is their order.
export default defineSchema({
  history: defineTable(fact).index("by_subject", ["machine", "subject"]),
  failures: defineTable(failure).index("by_subject", ["machine", "subject", "state", "event"]).index("by_event", ["machine", "state", "event"]),
});
