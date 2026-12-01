import { v } from "convex/values";
import { defineMachine } from "../machine.js";
import schema from "./schema.fixture.js";

// A coffee order, whose three timers are deadlines in its states: the
// library fills each from its `after` on entering the state. Two dots in the
// name, so none of this deploys.

export const START_WITHIN_MS = 120_000;
export const BREW_MS = 180_000;
export const COLLECT_WITHIN_MS = 900_000;

// The shop's own flaws, as rows a test breaks and fixes: `frother` jams on a four-shot order.
const broken = async (db: { query(table: "bugs"): { collect(): Promise<{ name: string; broken: boolean }[]> } }, name: string) =>
  (await db.query("bugs").collect()).some((bug) => bug.name === name && bug.broken);

export const order = defineMachine(
  schema,
  {
    name: "order",
    table: "orders",
    description: "A coffee, from the customer paying to them walking off with it, or getting their money back.",
    callers: { customer: "Only the customer can do that.", barista: "Only a barista can do that." },
    events: { customer: { PLACE: {}, ADD_SHOT: {}, CANCEL: {}, COLLECT: {} }, barista: { START: { barista: v.string() } } },
    guards: { underFourShots: "That's already four shots." },
    states: {
      start: { on: { PLACE: { to: "waiting", effect: "place", description: "The customer pays for a single-shot coffee." } } },
      waiting: {
        description: "Paid for, and in the queue for a barista.",
        timers: { NOBODY_STARTED: { at: "startBy", after: START_WITHIN_MS, description: "Nobody started it within two minutes of paying." } },
        on: {
          NOBODY_STARTED: { to: "refunded", effect: "refundUnstarted", description: "The shop refunds an order nobody got to." },
          ADD_SHOT: { guard: "underFourShots", effect: "addShot", description: "The customer adds a shot while it waits, which doesn't move their place in the queue." },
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
    guards: { underFourShots: (_ctx, { state }) => state.shots < 4 },
    effects: {
      // `startBy` is the library's: it fills it from `after`.
      place: async () => ({ kind: "waiting", shots: 1 }),
      addShot: async (_ctx, { state }) => ({ ...state, shots: state.shots + 1 }),
      startBrewing: async (_ctx, { state, event }) => ({ kind: "brewing", shots: state.shots, barista: event.barista }),
      serve: async (ctx, { state }) => {
        if (state.shots === 4 && (await broken(ctx.db, "frother"))) throw new Error("The frother jammed on a four-shot order.");
        return { kind: "ready", readyAt: Date.now() };
      },
      collect: async () => ({ kind: "collected", collectedAt: Date.now() }),
      refundUnstarted: async () => ({ kind: "refunded", reason: "Nobody started it." }),
      cancel: async () => ({ kind: "refunded", reason: "Cancelled." }),
    },
  },
);
