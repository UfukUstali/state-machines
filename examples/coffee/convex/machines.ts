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
import { order, relay } from "./order";
import schema from "./schema";

// The shop's catalog, with its timers delivered from deadlines by one Batch
// Worker loop: timerWork finds the rows due, timerRun delivers each.
export const machines: Machines<typeof schema> = defineMachines(
  schema,
  [order, relay],
  {
    mutation,
    internalMutation,
    internalQuery,
    deliver: internal.machines.deliver,
    component: components.stateMachines,
    timers: {
      worker: components.batchWorker,
      work: internal.machines.timerWork,
      run: internal.machines.timerRun,
    },
  },
);

export const deliver = machines.internalMutation({
  args: deliveryArgs,
  handler: machines.deliver,
});
export const timerWork = machines.internalQuery({
  args: timerWorkArgs,
  returns: timerWorkReturns,
  handler: machines.timerWork,
});
export const timerRun = machines.internalMutation({
  args: timerRunArgs,
  returns: timerRunReturns,
  handler: machines.timerRun,
});
export const failingTimers = machines.internalQuery({
  args: {},
  handler: machines.failingTimers,
});
export const retryTimers = machines.internalMutation({
  args: {
    machine: v.optional(v.string()),
    state: v.optional(v.string()),
    event: v.optional(v.string()),
  },
  handler: machines.retryTimers,
});
export const wakeTimers = machines.internalMutation({
  args: {},
  handler: machines.wakeTimers,
});
