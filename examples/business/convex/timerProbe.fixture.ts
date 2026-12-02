// A separate test schema for timer contracts, not a deployed app table.
import { defineSchema, defineTable, internalMutationGeneric, internalQueryGeneric, makeFunctionReference, mutationGeneric } from "convex/server";
import { v } from "convex/values";
import { defineMachine, defineMachines, deliveryArgs, timerRunArgs, timerRunReturns, timerWorkArgs, timerWorkReturns } from "@convex-dev/state-machines";
import { components } from "./_generated/api";

export const probeSchema = defineSchema({
  counters: defineTable({
    state: v.union(
      v.object({ kind: v.literal("running"), ticks: v.number(), tickAt: v.number() }),
      v.object({ kind: v.literal("stuck"), lateAt: v.number() }),
      v.object({ kind: v.literal("done") }),
    ),
  })
    .index("by_state_tickAt", ["state.kind", "state.tickAt"])
    .index("by_state_lateAt", ["state.kind", "state.lateAt"]),
});
export const counter = defineMachine(
  probeSchema,
  {
    name: "counter",
    table: "counters",
    history: false,
    events: { server: { CREATE: {}, KEEP: {}, STICK: {}, FINISH: {} } },
    states: {
      start: { on: { CREATE: { to: "running", effect: "start" } } },
      // TICK's deadline is the library's: set on entering, and again each time it fires and the counter stays.
      running: {
        timers: { TICK: { at: "tickAt", after: 1_000 } },
        on: {
          TICK: { effect: "tick" },
          KEEP: { effect: "keep" },
          STICK: { to: "stuck", effect: "stick" },
          FINISH: { to: "done" },
        },
      },
      // LATE's deadline is the effect's, and its step stays put without moving it: STILL_DUE every time.
      stuck: {
        timers: { LATE: { at: "lateAt" } },
        on: { LATE: { effect: "keep" }, FINISH: { to: "done" } },
      },
      done: {},
    },
  },
  {
    effects: {
      // An effect leaves out a deadline the library owns.
      start: async () => ({ kind: "running", ticks: 0 }),
      tick: async (_ctx, { state }) => ({ kind: "running", ticks: state.ticks + 1 }),
      keep: async (_ctx, { state }) => state,
      stick: async () => ({ kind: "stuck", lateAt: Date.now() + 1_000 }),
    },
  },
);
const ref = (name: string) => makeFunctionReference(`timerProbe.fixture:${name}`) as never;
export const probeCatalog = defineMachines(probeSchema, [counter], {
  mutation: mutationGeneric,
  internalMutation: internalMutationGeneric,
  internalQuery: internalQueryGeneric,
  deliver: makeFunctionReference<"mutation">("timerProbe.fixture:fire") as unknown as import("convex/server").FunctionReference<"mutation", "internal">,
  component: components.stateMachines,
  timers: { worker: components.batchWorker, work: ref("timerWork"), run: ref("timerRun") },
});
const internal = probeCatalog.internalMutation;
export const fire = internal({ args: deliveryArgs, handler: probeCatalog.deliver });
export const timerWork = probeCatalog.internalQuery({ args: timerWorkArgs, returns: timerWorkReturns, handler: probeCatalog.timerWork });
export const timerRun = internal({ args: timerRunArgs, returns: timerRunReturns, handler: probeCatalog.timerRun });
export const failingTimers = probeCatalog.internalQuery({ args: {}, handler: probeCatalog.failingTimers });
export const retryTimers = internal({ args: { machine: v.optional(v.string()) }, handler: probeCatalog.retryTimers });
export const create = internal({ args: {}, handler: async (ctx) => await counter.create(ctx, {}, { type: "CREATE" }) });
const send = (type: "KEEP" | "STICK" | "FINISH") =>
  internal({ args: { id: v.id("counters") }, handler: async (ctx, { id }) => await counter.send(ctx, id, { type }) });
export const keep = send("KEEP");
export const stick = send("STICK");
export const finish = send("FINISH");
export const purge = internal({ args: { id: v.id("counters") }, handler: async (ctx, { id }) => await counter.purge(ctx, id, { force: true }) });

const publicMutation = probeCatalog.mutation;
export const publicCreate = publicMutation({ args: {}, handler: async (ctx) => await counter.create(ctx, {}, { type: "CREATE" } as never) });
