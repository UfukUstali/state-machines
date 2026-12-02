import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import schema from "./schema";

// A coffee order, from the customer paying to them walking off with it, or
// getting their money back. Customers place, add shots, cancel and collect;
// baristas start. The clock does the rest: three timers, each a deadline in
// its state (states.ts), that the library sets on entering the state.
//
// Anyone can act as either role here, as this shop has no sign-in. A real app
// checks `ctx.auth` in `callers`.

export const MAX_SHOTS = 4;
export const START_WITHIN_MS = 2 * 60_000;
export const BREW_MS = 3 * 60_000;
export const COLLECT_WITHIN_MS = 15 * 60_000;

export const order = defineMachine(
  schema,
  {
    name: "order",
    table: "orders",
    description: "A coffee, from the customer paying to them walking off with it, or getting their money back.",
    callers: { customer: "Only the customer can do that.", barista: "Only a barista can do that." },
    events: {
      customer: { PLACE: {}, ADD_SHOT: {}, CANCEL: {}, COLLECT: {} },
      barista: { START: { barista: v.string() } },
    },
    guards: { underFourShots: "That's already four shots." },
    states: {
      start: { on: { PLACE: { to: "waiting", effect: "place", description: "The customer pays for a single-shot coffee." } } },
      waiting: {
        description: "Paid for, and in the queue for a barista.",
        timers: { NOBODY_STARTED: { at: "startBy", after: START_WITHIN_MS, description: "Nobody started it within two minutes of paying." } },
        on: {
          NOBODY_STARTED: { to: "refunded", effect: "refundUnstarted", description: "The shop refunds an order nobody got to." },
          ADD_SHOT: { guard: "underFourShots", effect: "addShot", description: "The customer adds a shot while it waits, which keeps its place in the queue." },
          START: { to: "brewing", effect: "startBrewing", description: "A barista picks it up." },
          CANCEL: { to: "refunded", effect: "cancel", description: "The customer changes their mind before it's made." },
        },
      },
      brewing: {
        description: "A barista is making it.",
        timers: { BREWED: { at: "brewedBy", after: BREW_MS, description: "It takes three minutes to make." } },
        on: { BREWED: { to: "ready", effect: "serve", description: "It goes on the counter." } },
      },
      ready: {
        description: "On the counter, waiting for the customer.",
        timers: { NOT_COLLECTED: { at: "collectBy", after: COLLECT_WITHIN_MS, description: "Nobody collected it within fifteen minutes." } },
        on: {
          NOT_COLLECTED: { to: "abandoned", description: "It's poured away." },
          COLLECT: { to: "collected", effect: "collect", description: "The customer takes it." },
        },
      },
      collected: { description: "The customer has it." },
      refunded: { description: "The customer got their money back." },
      abandoned: { description: "Made, and never collected." },
    },
  },
  {
    callers: { customer: () => true, barista: () => true },
    guards: { underFourShots: (_ctx, { state }) => state.shots < MAX_SHOTS },
    // Each returns the state it enters. The library fills in the deadline.
    effects: {
      place: async () => ({ kind: "waiting", shots: 1 }),
      addShot: async (_ctx, { state }) => ({ ...state, shots: state.shots + 1 }),
      startBrewing: async (_ctx, { state, event }) => ({ kind: "brewing", shots: state.shots, barista: event.barista }),
      serve: async () => ({ kind: "ready", readyAt: Date.now() }),
      collect: async () => ({ kind: "collected", collectedAt: Date.now() }),
      refundUnstarted: async () => ({ kind: "refunded", reason: "Nobody started it." }),
      cancel: async () => ({ kind: "refunded", reason: "Cancelled." }),
    },
  },
);
