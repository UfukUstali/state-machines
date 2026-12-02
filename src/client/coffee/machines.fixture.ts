import { componentsGeneric, internalMutationGeneric, internalQueryGeneric, makeFunctionReference, mutationGeneric } from "convex/server";
import { v } from "convex/values";
import type { ComponentApi } from "../../component/_generated/component.js";
import { defineMachine, defineMachines, deliveryArgs, timerRunArgs, timerRunReturns, timerWorkArgs, timerWorkReturns } from "../machine.js";
import { order } from "./order.fixture.js";
import schema from "./schema.fixture.js";

// A coffee shop's machines (its order is in order.fixture.ts), whose timers
// are deadlines in their states, delivered by the component's one Batch Worker loop. Two dots
// in the name, so none of this deploys.

// The app's components, as an app's generated api would have them.
const components = componentsGeneric() as unknown as { stateMachines: ComponentApi };

export const CHECK_EVERY_MS = 30_000;

// A grinder checks itself every 30 seconds while it's on: a timer whose step stays put, so it repeats.
export const grinder = defineMachine(
  schema,
  {
    name: "grinder",
    table: "grinders",
    description: "The shop's grinder, which checks its burrs while it's on.",
    callers: { staff: "Only staff can do that." },
    events: { staff: { SWITCH_ON: {}, SWITCH_OFF: {} } },
    states: {
      start: { on: { SWITCH_ON: { to: "on", effect: "switchOn", description: "Someone switches it on." } } },
      on: {
        description: "Grinding, and checking itself.",
        timers: { CHECK: { at: "checkBy", after: CHECK_EVERY_MS, description: "Every 30 seconds." } },
        on: { CHECK: { effect: "check", description: "It checks its burrs, and stays on." }, SWITCH_OFF: { to: "off", description: "Someone switches it off." } },
      },
      off: { description: "Switched off." },
    },
  },
  {
    callers: { staff: () => true },
    effects: { switchOn: async () => ({ kind: "on", checks: 0 }), check: async (_ctx, { state }) => ({ ...state, checks: state.checks + 1 }) },
  },
);

export const COUNT_EVERY_MS = 3_600_000;

// A till counts its cash at `countBy`, which its effect owns: the jammed till's count forgets to set the next one.
export const till = defineMachine(
  schema,
  {
    name: "till",
    table: "tills",
    description: "A till, which counts its cash every hour while it's open.",
    callers: { staff: "Only staff can do that." },
    events: { staff: { OPEN: { countBy: v.number() }, CLOSE: {} } },
    states: {
      start: { on: { OPEN: { to: "open", effect: "open", description: "Someone opens the till, and says when to count it." } } },
      open: {
        description: "Taking money.",
        timers: { COUNT: { at: "countBy", description: "Its next count is due." } },
        on: { COUNT: { effect: "count", description: "It counts the cash, and sets its next count." }, CLOSE: { to: "closed", description: "The shop closes." } },
      },
      closed: { description: "Closed for the day." },
    },
  },
  {
    callers: { staff: () => true },
    effects: {
      open: async (_ctx, { event }) => ({ kind: "open", counts: 0, countBy: event.countBy }),
      count: async (_ctx, { row, state }) => ({ ...state, counts: state.counts + 1, countBy: row.name === "jammed" ? state.countBy : Date.now() + COUNT_EVERY_MS }),
    },
  },
);

export const STEAM_MS = 60_000;
export const REST_MS = 120_000;

// A jug of milk whose DONE timer is in two states: steamed, then rested. A stuck thermometer breaks the steaming's.
export const jug = defineMachine(
  schema,
  {
    name: "jug",
    table: "jugs",
    description: "A jug of milk, steamed and then left to rest.",
    callers: { staff: "Only staff can do that." },
    events: { staff: { STEAM: {} } },
    states: {
      start: { on: { STEAM: { to: "steaming", description: "Someone starts steaming it." } } },
      steaming: { timers: { DONE: { at: "doneBy", after: STEAM_MS } }, on: { DONE: { to: "resting", effect: "rest", description: "Steamed." } } },
      resting: { timers: { DONE: { at: "doneBy", after: REST_MS } }, on: { DONE: { to: "cold", description: "Left too long." } } },
      cold: {},
    },
  },
  {
    callers: { staff: () => true },
    effects: {
      rest: async (ctx) => {
        if ((await ctx.db.query("bugs").collect()).some((bug) => bug.name === "thermometer" && bug.broken)) throw new Error("The thermometer is stuck.");
        return { kind: "resting" };
      },
    },
  },
);

export const RELAY_MS = 5_000;

// A chain of relays: the armed one's FIRE timer, or a caller's PUSH, sends HOP to the next by an ignore link, each a
// sub-transaction a level deeper, which sends it on. The last relay arms itself, so the deepest hop sets a deadline.
export const relay = defineMachine(
  schema,
  {
    name: "relay",
    table: "relays",
    history: false,
    callers: { anyone: "" },
    events: { anyone: { ARM: {}, JOIN: {}, PUSH: {} }, relay: { HOP: {} } },
    guards: { last: "There's a relay after this one." },
    states: {
      start: { on: { ARM: { to: "armed" }, JOIN: { to: "idle" } } },
      armed: {
        timers: { FIRE: { at: "fireBy", after: RELAY_MS } },
        on: { FIRE: { to: "fired", sends: [{ machine: "relay", event: "HOP", onRefused: "ignore" }] }, PUSH: { to: "fired", sends: [{ machine: "relay", event: "HOP", onRefused: "ignore" }] } },
      },
      idle: { on: { HOP: [{ to: "armed", guard: "last" }, { to: "hopped", sends: [{ machine: "relay", event: "HOP", onRefused: "ignore" }] }] } },
      fired: {},
      hopped: {},
    },
  },
  { callers: { anyone: () => true }, guards: { last: (_ctx, { row }) => !row.next }, links: { "relay.HOP": ({ row }) => (row.next ? [row.next] : []) } },
);

// The shop's catalog, as an app's is made, with its timers delivered from deadlines.
const ref = (name: string) => makeFunctionReference(`coffee/machines.fixture:${name}`) as never;
export const machines = defineMachines(schema, [order, grinder, till, jug, relay], {
  mutation: mutationGeneric,
  internalMutation: internalMutationGeneric,
  internalQuery: internalQueryGeneric,
  deliver: ref("deliver"),
  component: components.stateMachines,
  timers: { work: ref("timerWork"), run: ref("timerRun") },
});
export const deliver = machines.internalMutation({ args: deliveryArgs, handler: machines.deliver });
export const timerWork = machines.internalQuery({ args: timerWorkArgs, returns: timerWorkReturns, handler: machines.timerWork });
export const timerRun = machines.internalMutation({ args: timerRunArgs, returns: timerRunReturns, handler: machines.timerRun });
export const failingTimers = machines.internalQuery({ args: {}, handler: machines.failingTimers });
export const retryTimers = machines.internalMutation({
  args: { machine: v.optional(v.string()), state: v.optional(v.string()), event: v.optional(v.string()) },
  handler: machines.retryTimers,
});
export const wakeTimers = machines.internalMutation({ args: {}, handler: machines.wakeTimers });
