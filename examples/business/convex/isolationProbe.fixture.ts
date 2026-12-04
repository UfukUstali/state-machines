// A timer's step sends HOP with ignore to a receiver, which sends BACK with
// rollback. The source is done by then and refuses BACK, so the receiver's
// step rolls back on its own and the timer's step stands.
import { defineSchema, defineTable, makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { defineMachine, defineMachines } from "@convex-dev/state-machines";
import { components } from "./_generated/api";

const state = v.union(v.object({ kind: v.literal("running") }), v.object({ kind: v.literal("done") }));
// The source's TICK is due at `tickAt`, a second after it starts running.
const sourceState = v.union(v.object({ kind: v.literal("running"), tickAt: v.number() }), v.object({ kind: v.literal("done") }));
export const isolationSchema = defineSchema({
  sources: defineTable({ state: sourceState }).index("by_state_tickAt", ["state.kind", "state.tickAt"]),
  receivers: defineTable({ state }),
  notes: defineTable({ text: v.string() }),
});
const source = defineMachine(
  isolationSchema,
  {
    name: "source",
    table: "sources",
    events: { server: { CREATE: {}, GO: {} }, receiver: { BACK: {} } },
    states: {
      start: { on: { CREATE: { to: "running" } } },
      running: {
        timers: { TICK: { at: "tickAt", after: 1_000 } },
        on: {
          TICK: { to: "done", effect: "finish", sends: [{ machine: "receiver", event: "HOP", onRefused: "ignore" }] },
          GO: { sends: [{ machine: "receiver", event: "HOP", onRefused: "ignore" }] },
          BACK: { to: "done" },
        },
      },
      done: {},
    },
  },
  {
    effects: {
      finish: async (ctx) => {
        await ctx.db.insert("notes", { text: "source" });
        return { kind: "done" };
      },
    },
    links: { "receiver.HOP": async ({ db }) => (await db.query("receivers").collect()).map((row) => row._id) },
  },
);
const receiver = defineMachine(
  isolationSchema,
  {
    name: "receiver",
    table: "receivers",
    events: { server: { CREATE: {} }, source: { HOP: {} } },
    states: {
      start: { on: { CREATE: { to: "running" } } },
      running: { on: { HOP: { effect: "note", sends: [{ machine: "source", event: "BACK", onRefused: "rollback" }] } } },
      done: {},
    },
  },
  {
    effects: {
      note: async (ctx) => {
        await ctx.db.insert("notes", { text: "receiver" });
        return { kind: "running" };
      },
    },
    links: { "source.BACK": async ({ db }) => (await db.query("sources").collect()).map((row) => row._id) },
  },
);
const ref = (name: string) => makeFunctionReference(`isolationProbe.fixture:${name}`) as never;
const catalog = defineMachines(isolationSchema, [source, receiver], {
  component: components.stateMachines,
  functions: { deliverEvent: ref("deliverEvent"), findDueTimers: ref("findDueTimers"), deliverDueTimers: ref("deliverDueTimers") },
});
const internal = catalog.internalMutation;
export const { deliverEvent, findDueTimers, deliverDueTimers } = catalog.defineFunctions();
export const create = internal({
  args: {},
  handler: async (ctx) => {
    await source.create(ctx, {}, { type: "CREATE" });
    await receiver.create(ctx, {}, { type: "CREATE" });
  },
});

// Unlike TICK, GO stays running until the receiver links back to finish it.
export const go = internal({
  args: {},
  handler: async (ctx) => await source.send(ctx, (await ctx.db.query("sources").unique())!._id, { type: "GO" }),
});
