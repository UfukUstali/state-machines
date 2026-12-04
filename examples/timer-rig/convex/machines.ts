import { defineMachines, type Machines } from "@convex-dev/state-machines";
import { components, internal } from "./_generated/api";
import { order, relay } from "./order";
import schema from "./schema";

// The shop's catalog, with its timers delivered from deadlines by the
// stateMachines component's loop: findDueTimers finds the rows due, deliverDueTimers
// delivers each.
export const machines: Machines<typeof schema> = defineMachines(schema, [order, relay], {
  component: components.stateMachines,
  functions: internal.machines,
});

export const { deliverEvent, findDueTimers, deliverDueTimers, listFailingTimers, retryFailingTimers, wakeTimerLoop, pruneHistory } = machines.defineFunctions();
