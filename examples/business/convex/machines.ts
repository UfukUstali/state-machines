import { v } from "convex/values";
import { defineMachines, deliveryArgs, timerRunArgs, timerRunReturns, timerWorkArgs, timerWorkReturns, type Machines } from "@convex-dev/state-machines";
import { components, internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { approval } from "./approval/approval";
import { review } from "./approval/review";
import { job } from "./job/job";
import { fulfillment } from "./order/fulfillment";
import { payment } from "./order/payment";
import schema from "./schema";
import { subscription } from "./subscription/subscription";
import { firstResponse, lifecycle, resolution } from "./ticket/ticket";

// The five scenarios' nine machines, in one list. The write guard
// (functions.ts), the delivery mutation below and the diagrams take them from
// here, and it throws at load if a state field in the schema has no machine,
// if machines on one row don't take the same start events, if a link or a
// create doesn't line up, or if a timer's deadline has no index. Every
// machine's timers are deadlines in its states, delivered by one Batch Worker
// loop: timerWork finds the rows due, timerRun delivers each.
export const machines: Machines<typeof schema> = defineMachines(
  schema,
  [payment, fulfillment, subscription, review, approval, lifecycle, firstResponse, resolution, job],
  {
    ...{ mutation, internalMutation, internalQuery },
    deliver: internal.machines.deliver,
    component: components.stateMachines,
    timers: { worker: components.batchWorker, work: internal.machines.timerWork, run: internal.machines.timerRun },
  },
);

// Due timers and isolated ignore links share one branded delivery mutation.
// A timer is delivered only if its row still holds that deadline.
export const deliver = machines.internalMutation({ args: deliveryArgs, handler: machines.deliver });
export const timerWork = machines.internalQuery({ args: timerWorkArgs, returns: timerWorkReturns, handler: machines.timerWork });
export const timerRun = machines.internalMutation({ args: timerRunArgs, returns: timerRunReturns, handler: machines.timerRun });

// Operator recovery and bounded retention, separate from provider inboxes. A
// timer whose step throws is recorded and retried after a backoff, 1 minute
// then 5, without holding up other rows: failingTimers lists it, and once
// fixed, retryTimers tries it now. A seed, import or migration that writes
// deadlines without the machines calls wakeTimers after.
export const failingTimers = machines.internalQuery({ args: {}, handler: machines.failingTimers });
export const retryTimers = machines.internalMutation({
  args: { machine: v.optional(v.string()), state: v.optional(v.string()), event: v.optional(v.string()) },
  handler: machines.retryTimers,
});
export const wakeTimers = machines.internalMutation({ args: {}, handler: machines.wakeTimers });
export const pruneHistory = machines.internalMutation({ args: { before: v.number() }, handler: machines.pruneHistory });
