import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { defineMachines, deliveryArgs, timerRunArgs, timerRunReturns, timerWorkArgs, timerWorkReturns, type Machines } from "@convex-dev/state-machines";
import { order } from "./order";
import schema from "./schema";

// The shop's catalog: every machine in one list (here, just the order), and
// the app's builders, made from Convex's raw ones (functions.ts re-exports
// them). It checks the machines against the schema when the app loads.
//
// Its type is written out because `deliver` and the timers' functions are
// typed by this module's own exports: TypeScript can't infer a value from itself.
export const machines: Machines<typeof schema> = defineMachines(schema, [order], {
  mutation,
  internalMutation,
  internalQuery,
  deliver: internal.machines.deliver,
  component: components.stateMachines,
  // The timers: one Batch Worker loop. timerWork finds the orders whose
  // deadline has passed, and timerRun delivers each its event.
  timers: { worker: components.batchWorker, work: internal.machines.timerWork, run: internal.machines.timerRun },
});

export const deliver = machines.internalMutation({ args: deliveryArgs, handler: machines.deliver });
export const timerWork = machines.internalQuery({ args: timerWorkArgs, returns: timerWorkReturns, handler: machines.timerWork });
export const timerRun = machines.internalMutation({ args: timerRunArgs, returns: timerRunReturns, handler: machines.timerRun });

// A timer whose step throws is recorded and retried after a backoff (1 minute,
// then 5, 25, 125, then every 6 hours), without holding up the other orders.
// For an operator, or an admin page that watches failingTimers live:
//   npx convex run machines:failingTimers
//   npx convex run machines:retryTimers '{"machine":"order"}'   (once fixed: tries them straight away)
//   npx convex run machines:wakeTimers   (after code writes deadlines itself, as seed.ts does)
//   npx convex run machines:pruneHistory '{"before":1767225600000}'
export const failingTimers = machines.internalQuery({ args: {}, handler: machines.failingTimers });
export const retryTimers = machines.internalMutation({
  args: { machine: v.optional(v.string()), state: v.optional(v.string()), event: v.optional(v.string()) },
  handler: machines.retryTimers,
});
export const wakeTimers = machines.internalMutation({ args: {}, handler: machines.wakeTimers });
export const pruneHistory = machines.internalMutation({ args: { before: v.number() }, handler: machines.pruneHistory });
