import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { defineMachines, deliveryArgs, timerRunArgs, timerRunReturns, timerWorkArgs, timerWorkReturns, type Machines } from "@convex-dev/state-machines";
import { project } from "./project";
import schema from "./schema";
import { version } from "./version";

// Every machine, in one list, and the app's builders, made from Convex's
// raw ones (functions.ts re-exports them). The delivery mutation below, the
// diagrams and the checks take them from here too, and it throws at load if
// a state field in the schema has no machine, if two machines share one, or
// if a link doesn't line up.
//
// Its type is written out because the delivery mutation's reference is typed
// by this module's own exports: TypeScript can't infer a value from itself.
export const machines: Machines<typeof schema> = defineMachines(schema, [project, version], {
  ...{ mutation, internalMutation, internalQuery },
  deliver: internal.machines.deliver,
  component: components.stateMachines,
  // The watchdog's deadlines, delivered by one Batch Worker loop: timerWork
  // finds the builds due, timerRun delivers each.
  timers: { worker: components.batchWorker, work: internal.machines.timerWork, run: internal.machines.timerRun },
});

// Each `ignore` link's event, which its sender runs with ctx.runMutation, so
// its writes are a sub-transaction the sender's step outlives when the
// receiver refuses. And each due timer the loop delivers, if the row still
// holds that deadline.
export const deliver = machines.internalMutation({ args: deliveryArgs, handler: machines.deliver });
export const timerWork = machines.internalQuery({ args: timerWorkArgs, returns: timerWorkReturns, handler: machines.timerWork });
export const timerRun = machines.internalMutation({ args: timerRunArgs, returns: timerRunReturns, handler: machines.timerRun });

// A timer whose step throws (a receiver's bug) is recorded and retried after
// a backoff, 1 minute then 5, without holding up the other builds. For an
// operator, or a page that watches failingTimers live (it's a query):
//   npx convex run machines:failingTimers
//   npx convex run machines:retryTimers '{"machine":"version"}'   (once fixed: tries them now)
//   npx convex run machines:wakeTimers   (after writing deadlines without the machines, as a migration might)
//   npx convex run machines:pruneHistory '{"before":1767225600000}'   (until `more` is false, or from a cron)
export const failingTimers = machines.internalQuery({ args: {}, handler: machines.failingTimers });
export const retryTimers = machines.internalMutation({
  args: { machine: v.optional(v.string()), state: v.optional(v.string()), event: v.optional(v.string()) },
  handler: machines.retryTimers,
});
export const wakeTimers = machines.internalMutation({ args: {}, handler: machines.wakeTimers });
export const pruneHistory = machines.internalMutation({ args: { before: v.number() }, handler: machines.pruneHistory });

// For the cron in crons.ts: throws while a timer is failing, so it shows in
// the logs without an operator asking. Fixed, it heals at its next retry, or
// at once with retryTimers.
export const checkTimers = machines.internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const failing = await machines.failingTimers(ctx);
    if (failing.length) throw new Error(`Failing timers: ${failing.map(({ machine, event, subject, error }) => `${machine} ${event} on ${subject} (${error})`).join(", ")}.`);
    return null;
  },
});
