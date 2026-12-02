import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import schema from "./schema";

// A cup of tea, from the customer paying to them walking off with it, or
// getting their money back. Customers place, add sugar, cancel and collect;
// staff start it. The clock does the rest: three timers, each a deadline in
// its state (states.ts), that the library sets on entering the state.
//
// Anyone can act as either role here, as this shop has no sign-in. A real app
// checks `ctx.auth` in `callers`.

export const MAX_SUGARS = 4;
export const START_WITHIN_MS = 2 * 60_000;
export const STEEP_MS = 3 * 60_000;
export const COLLECT_WITHIN_MS = 15 * 60_000;

export const order = defineMachine(
  schema,
  {
    name: "order",
    table: "orders",
    description: "A cup of tea, from the customer paying to them walking off with it, or getting their money back.",
    callers: { customer: "Only the customer can do that.", staff: "Only the staff can do that." },
    events: {
      customer: { PLACE: {}, ADD_SUGAR: {}, CANCEL: {}, COLLECT: {} },
      staff: { START: { madeBy: v.string() } },
    },
    guards: { underFourSugars: "That's already four sugars." },
    states: {
      start: { on: { PLACE: { to: "waiting", effect: "place", description: "The customer pays for a cup of tea, with no sugar yet." } } },
      waiting: {
        description: "Paid for, and in the queue to be made.",
        timers: { NOBODY_STARTED: { at: "startBy", after: START_WITHIN_MS, description: "Nobody started it within two minutes of paying." } },
        on: {
          NOBODY_STARTED: { to: "refunded", effect: "refundUnstarted", description: "The shop refunds an order nobody got to." },
          ADD_SUGAR: { guard: "underFourSugars", effect: "addSugar", description: "The customer adds a sugar while it waits, which keeps its place in the queue." },
          START: { to: "steeping", effect: "startSteeping", description: "Someone behind the counter pours the water on." },
          CANCEL: { to: "refunded", effect: "cancel", description: "The customer changes their mind before it's made." },
        },
      },
      steeping: {
        description: "The tea is steeping in the pot.",
        timers: { STEEPED: { at: "steepUntil", after: STEEP_MS, description: "It steeps for three minutes." } },
        on: { STEEPED: { to: "ready", effect: "serve", description: "It's poured and goes on the counter." } },
      },
      ready: {
        description: "It sits on the counter, waiting for the customer.",
        timers: { WENT_COLD: { at: "collectBy", after: COLLECT_WITHIN_MS, description: "Nobody collected it within fifteen minutes, and it has gone cold." } },
        on: {
          WENT_COLD: { to: "cold", description: "It's poured away." },
          COLLECT: { to: "collected", effect: "collect", description: "The customer takes it." },
        },
      },
      collected: { description: "The customer has it." },
      refunded: { description: "The customer got their money back." },
      cold: { description: "Made, never collected, and poured away." },
    },
  },
  {
    callers: { customer: () => true, staff: () => true },
    guards: { underFourSugars: (_ctx, { state }) => state.sugars < MAX_SUGARS },
    // Each returns the state it enters. The library fills in the deadline.
    effects: {
      place: async () => ({ kind: "waiting", sugars: 0 }),
      addSugar: async (_ctx, { state }) => ({ ...state, sugars: state.sugars + 1 }),
      startSteeping: async (_ctx, { state, event }) => ({ kind: "steeping", sugars: state.sugars, madeBy: event.madeBy }),
      serve: async () => ({ kind: "ready", readyAt: Date.now() }),
      collect: async () => ({ kind: "collected", collectedAt: Date.now() }),
      refundUnstarted: async () => ({ kind: "refunded", reason: "Nobody started it." }),
      cancel: async () => ({ kind: "refunded", reason: "Cancelled." }),
    },
  },
);
