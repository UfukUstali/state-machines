import { defineMachines, type Machines } from "@convex-dev/state-machines";
import { components, internal } from "./_generated/api";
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
// guard (functions.ts), the functions below and the diagrams take them
// from here, and it throws at load if a state field has no machine or two, if
// a link or a create doesn't line up, or if a timed state has no index on its
// deadline. Timers are deadlines in the states, delivered by the component's
// loop: findDueTimers finds the rows due, deliverDueTimers delivers each.
export const machines: Machines<typeof schema> = defineMachines(schema, [booking, match, player, post, revision, kyc, onboarding, access, delivery], {
  component: components.stateMachines,
  functions: internal.machines,
});

// The loop's deliveries and isolated ignore links share deliverEvent, a branded
// internal mutation. A timer step that throws is recorded and retried after a
// backoff, without stopping other rows: listFailingTimers lists it, and
// retryFailingTimers tries it now. Code that writes deadlines without the library,
// such as a seed, calls wakeTimerLoop, as the loop may be asleep past them.
export const { deliverEvent, findDueTimers, deliverDueTimers, listFailingTimers, retryFailingTimers, wakeTimerLoop, pruneHistory } = machines.defineFunctions();
