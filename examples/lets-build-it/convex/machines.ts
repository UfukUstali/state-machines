import { v } from "convex/values";
import { components, internal } from "./_generated/api";
import { defineMachines, type Machines } from "@convex-dev/state-machines";
import { project } from "./project";
import schema from "./schema";
import { version } from "./version";

// Every machine, in one list. The catalog makes the app's builders
// (functions.ts re-exports them), the diagrams and the checks take the
// machines from here, and it throws at load if a state field in the schema
// has no machine, if two machines share one, or if a link doesn't line up.
//
// Its type is written out because `functions` is typed by this module's own
// exports: TypeScript can't infer a value from itself.
export const machines: Machines<typeof schema> = defineMachines(schema, [project, version], {
  component: components.stateMachines,
  functions: internal.machines,
});

// `deliverEvent` runs each `ignore` link's event in a sub-transaction the sender's
// step outlives when the receiver refuses, and each due timer the loop
// delivers. findDueTimers and deliverDueTimers are the loop: the watchdog's deadlines.
// A timer whose step throws (a receiver's bug) is recorded and retried after
// a backoff, 1 minute then 5, without holding up the other builds. For an
// operator, or a page that watches listFailingTimers live (it's a query):
//   npx convex run machines:listFailingTimers
//   npx convex run machines:retryFailingTimers '{"machine":"version"}'   (once fixed: tries them now)
//   npx convex run machines:wakeTimerLoop   (after writing deadlines without the machines, as a migration might)
//   npx convex run machines:pruneHistory '{"before":1767225600000}'   (until `more` is false, or from a cron)
export const { deliverEvent, findDueTimers, deliverDueTimers, listFailingTimers, retryFailingTimers, wakeTimerLoop, pruneHistory } = machines.defineFunctions();

// For the cron in crons.ts: throws while a timer is failing, so it shows in
// the logs without an operator asking. Fixed, it heals at its next retry, or
// at once with retryFailingTimers.
export const checkTimers = machines.internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const failing = await machines.listFailingTimers(ctx);
    if (failing.length) throw new Error(`Failing timers: ${failing.map(({ machine, event, subject, error }) => `${machine} ${event} on ${subject} (${error})`).join(", ")}.`);
    return null;
  },
});
