import { v } from "convex/values";
import {
  defineMachines,
  deliveryArgs,
  timerRunArgs,
  timerRunReturns,
  timerWorkArgs,
  timerWorkReturns,
  type Machines,
} from "@convex-dev/state-machines";
import { components, internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation } from "./_generated/server";
import { booking } from "./booking/booking";
import { delivery } from "./dispatch/delivery";
import { kyc } from "./kyc/kyc";
import { access, onboarding } from "./kyc/parallel";
import { match } from "./lobby/match";
import { player } from "./lobby/player";
import { post } from "./publishing/post";
import { revision } from "./publishing/revision";
import schema from "./schema";

// Every machine, in one list, as the root's convex/machines.ts. The write
// guard (functions.ts), the delivery mutation below and the diagrams take them
// from here, and it throws at load if a state field has no machine or two, if
// a link or a create doesn't line up, or if a timed state has no index on its
// deadline. Timers are deadlines in the states, delivered by one Batch Worker
// loop: timerWork finds the rows due, timerRun delivers each.
export const machines: Machines<typeof schema> = defineMachines(schema, [booking, match, player, post, revision, kyc, onboarding, access, delivery], {
  mutation, internalMutation, internalQuery, deliver: internal.machines.deliver, component: components.stateMachines,
  timers: { worker: components.batchWorker, work: internal.machines.timerWork, run: internal.machines.timerRun },
});

// The loop's deliveries and isolated ignore links share this branded internal mutation.
export const deliver = machines.internalMutation({ args: deliveryArgs, handler: machines.deliver });
export const timerWork = machines.internalQuery({ args: timerWorkArgs, returns: timerWorkReturns, handler: machines.timerWork });
export const timerRun = machines.internalMutation({ args: timerRunArgs, returns: timerRunReturns, handler: machines.timerRun });

// A timer step that throws is recorded and retried after a backoff, without
// stopping other rows: failingTimers lists it, and retryTimers tries it now.
export const failingTimers = machines.internalQuery({ args: {}, handler: machines.failingTimers });
export const retryTimers = machines.internalMutation({
  args: { machine: v.optional(v.string()), state: v.optional(v.string()), event: v.optional(v.string()) },
  handler: machines.retryTimers,
});
// For code that writes deadlines without the library, such as a seed: wakes
// the loop, which may be asleep past them.
export const wakeTimers = machines.internalMutation({ args: {}, handler: machines.wakeTimers });
export const pruneHistory = machines.internalMutation({ args: { before: v.number() }, handler: machines.pruneHistory });
