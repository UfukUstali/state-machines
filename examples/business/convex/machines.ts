import { defineMachines, type Machines } from "@convex-dev/state-machines";
import { components, internal } from "./_generated/api";
import { approval } from "./approval/approval";
import { review } from "./approval/review";
import { job } from "./job/job";
import { fulfillment } from "./order/fulfillment";
import { payment } from "./order/payment";
import schema from "./schema";
import { subscription } from "./subscription/subscription";
import { firstResponse, lifecycle, resolution } from "./ticket/ticket";

// The five scenarios' nine machines, in one list. The write guard
// (functions.ts), the functions below and the diagrams take them from
// here, and it throws at load if a state field in the schema has no machine,
// if machines on one row don't take the same start events, if a link or a
// create doesn't line up, or if a timer's deadline has no index. Every
// machine's timers are deadlines in its states, delivered by the component's
// loop: findDueTimers finds the rows due, deliverDueTimers delivers each.
export const machines: Machines<typeof schema> = defineMachines(
  schema,
  [payment, fulfillment, subscription, review, approval, lifecycle, firstResponse, resolution, job],
  { component: components.stateMachines, functions: internal.machines },
);

// Due timers and isolated ignore links share one branded delivery mutation,
// deliverEvent. A timer is delivered only if its row still holds that deadline.
// Operator recovery and bounded retention, separate from provider inboxes: a
// timer whose step throws is recorded and retried after a backoff, 1 minute
// then 5, without holding up other rows. listFailingTimers lists it, and once
// fixed, retryFailingTimers tries it now. A seed, import or migration that writes
// deadlines without the machines calls wakeTimerLoop after.
export const { deliverEvent, findDueTimers, deliverDueTimers, listFailingTimers, retryFailingTimers, wakeTimerLoop, pruneHistory } = machines.defineFunctions();
