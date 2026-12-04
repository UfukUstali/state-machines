import { components, internal } from "./_generated/api";
import { defineMachines, type Machines } from "@convex-dev/state-machines";
import { order } from "./order";
import schema from "./schema";

// The shop's catalog: every machine in one list (here, just the order). It
// checks the machines against the schema when the app loads, and makes the
// app's builders (functions.ts re-exports them).
//
// Its type is written out because `functions` is typed by this module's own
// exports: TypeScript can't infer a value from itself.
export const machines: Machines<typeof schema> = defineMachines(schema, [order], {
  component: components.stateMachines,
  functions: internal.machines,
});

// The functions the library calls back in the app (deliverEvent, and the timers'
// loop: findDueTimers and deliverDueTimers), and four for an operator. A timer whose step
// throws is recorded and retried after a backoff (1 minute, then 5, 25, 125,
// then every 6 hours), without holding up the other orders.
//   npx convex run machines:listFailingTimers
//   npx convex run machines:retryFailingTimers '{"machine":"order"}'   (once fixed: tries them straight away)
//   npx convex run machines:wakeTimerLoop   (after code writes deadlines itself, as seed.ts does)
//   npx convex run machines:pruneHistory '{"before":1767225600000}'
export const { deliverEvent, findDueTimers, deliverDueTimers, listFailingTimers, retryFailingTimers, wakeTimerLoop, pruneHistory } = machines.defineFunctions();
