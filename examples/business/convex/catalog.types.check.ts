// Compile-time checks for the catalog and its operators. Nothing runs this
// file. Each expected error must really be an error when this app typechecks.
import { defineMachine, defineMachines } from "@convex-dev/state-machines";
import type { MutationCtx } from "./functions";
import { machines } from "./machines";
import { probeSchema, counter } from "./timerProbe.fixture";
import { internal } from "./_generated/api";

declare const ctx: MutationCtx;
export async function publicOperators() {
  // @ts-expect-error listFailingTimers requires the internal brand
  await machines.listFailingTimers(ctx);
  // @ts-expect-error retryFailingTimers requires the internal brand
  await machines.retryFailingTimers(ctx, { machine: "payment" });
  // @ts-expect-error wakeTimerLoop requires the internal brand
  await machines.wakeTimerLoop(ctx);
  // @ts-expect-error pruneHistory requires the internal brand
  await machines.pruneHistory(ctx, { before: 0 });
  // @ts-expect-error delivery requires the internal brand
  await machines.deliverEvent(ctx, { machine: "payment", id: "id", event: "NEVER_PAID", dueAt: 0 });
}

// @ts-expect-error a public mutation cannot be the delivery reference
const publicDelivery: typeof internal.machines.deliverEvent = {} as import("convex/server").FunctionReference<"mutation", "public">;
void publicDelivery;

// The same definition compiles once its missing refusal policy is supplied.
const missingPolicy = {
  name: "missingPolicy",
  table: "counters",
  events: { server: { CREATE: {}, GO: {} } },
  states: {
    start: { on: { CREATE: { to: "done" } } },
    running: { on: { GO: { sends: [{ machine: "other", event: "HOP" }] } } },
    stuck: {},
    done: {},
  },
} as const;
// @ts-expect-error every link must name its refusal policy
defineMachine(probeSchema, missingPolicy, { links: { "other.HOP": () => [] } });
defineMachine(
  probeSchema,
  {
    ...missingPolicy,
    states: { ...missingPolicy.states, running: { on: { GO: { sends: [{ machine: "other", event: "HOP", onRefused: "ignore" }] } } } },
  },
  { links: { "other.HOP": () => [] } },
);

// A catalog's builders default to Convex's own. Its functions, when it names them, are all three.
defineMachines(probeSchema, [counter], {});
// @ts-expect-error `functions` without deliverDueTimers
defineMachines(probeSchema, [counter], { functions: { deliverEvent: internal.machines.deliverEvent, findDueTimers: internal.machines.findDueTimers } });
