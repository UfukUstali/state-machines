import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import schema from "./schema";

// A coffee order, as in the library's coffee fixture, with short timers so a
// run takes minutes. Collecting takes long enough that the loop sleeps
// until its deadline, which it fires with no ping.

export const START_WITHIN_MS = 10_000;
export const BREW_MS = 5_000;
export const COLLECT_WITHIN_MS = 90_000;

// The shop's own flaws, as rows a run breaks and fixes: `frother` jams on a four-shot order.
const broken = async (
  db: {
    query(table: "bugs"): {
      collect(): Promise<{ name: string; broken: boolean }[]>;
    };
  },
  name: string,
) =>
  (await db.query("bugs").collect()).some(
    (bug) => bug.name === name && bug.broken,
  );

export const order = defineMachine(
  schema,
  {
    name: "order",
    table: "orders",
    description:
      "A coffee, from the customer paying to them walking off with it, or getting their money back.",
    callers: {
      customer: "Only the customer can do that.",
      barista: "Only a barista can do that.",
    },
    events: {
      customer: { PLACE: {}, ADD_SHOT: {}, CANCEL: {}, COLLECT: {} },
      barista: { START: { barista: v.string() } },
    },
    guards: { underFourShots: "That's already four shots." },
    states: {
      start: {
        on: {
          PLACE: {
            to: "waiting",
            effect: "place",
            description: "The customer pays for a single-shot coffee.",
          },
        },
      },
      waiting: {
        description: "Paid for, and in the queue for a barista.",
        timers: {
          NOBODY_STARTED: {
            at: "startBy",
            after: START_WITHIN_MS,
            description: "Nobody started it within ten seconds of paying.",
          },
        },
        on: {
          NOBODY_STARTED: {
            to: "refunded",
            effect: "refundUnstarted",
            description: "The shop refunds an order nobody got to.",
          },
          ADD_SHOT: {
            guard: "underFourShots",
            effect: "addShot",
            description: "The customer adds a shot while it waits.",
          },
          START: {
            to: "brewing",
            effect: "startBrewing",
            description: "A barista picks it up.",
          },
          CANCEL: {
            to: "refunded",
            effect: "cancel",
            description: "The customer changes their mind before it's made.",
          },
        },
      },
      brewing: {
        description: "A barista is making it.",
        timers: {
          BREWED: {
            at: "brewedBy",
            after: BREW_MS,
            description: "It takes five seconds to make.",
          },
        },
        on: {
          BREWED: {
            to: "ready",
            effect: "serve",
            description: "It goes on the counter.",
          },
        },
      },
      ready: {
        description: "On the counter, waiting for the customer.",
        timers: {
          NOT_COLLECTED: {
            at: "collectBy",
            after: COLLECT_WITHIN_MS,
            description: "Nobody collected it within 90 seconds.",
          },
        },
        on: {
          NOT_COLLECTED: { to: "abandoned", description: "It's poured away." },
          COLLECT: {
            to: "collected",
            effect: "collect",
            description: "The customer takes it.",
          },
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
      place: async () => ({ kind: "waiting", shots: 1 }),
      addShot: async (_ctx, { state }) => ({
        ...state,
        shots: state.shots + 1,
      }),
      startBrewing: async (_ctx, { state, event }) => ({
        kind: "brewing",
        shots: state.shots,
        barista: event.barista,
      }),
      serve: async (ctx, { state }) => {
        if (state.shots === 4 && (await broken(ctx.db, "frother")))
          throw new Error("The frother jammed on a four-shot order.");
        return { kind: "ready", readyAt: Date.now() };
      },
      collect: async () => ({ kind: "collected", collectedAt: Date.now() }),
      refundUnstarted: async () => ({
        kind: "refunded",
        reason: "Nobody started it.",
      }),
      cancel: async () => ({ kind: "refunded", reason: "Cancelled." }),
    },
  },
);

export const RELAY_MS = 5_000;

// A chain of relays: the armed one's timer, or a caller's PUSH, sends HOP to
// the next by an ignore link (each a sub-transaction a level deeper), which
// sends it on. The last relay arms itself, so the deepest hop sets a deadline
// and pings the loop from the bottom of the chain.
export const relay = defineMachine(
  schema,
  {
    name: "relay",
    table: "relays",
    description: "A relay in a chain, for nesting a timer's links.",
    callers: { anyone: "Anyone can." },
    events: { anyone: { ARM: {}, JOIN: {}, PUSH: {} }, relay: { HOP: {} } },
    guards: { last: "There's a relay after this one." },
    states: {
      start: {
        on: {
          ARM: { to: "armed", effect: "arm" },
          JOIN: { to: "idle", effect: "join" },
        },
      },
      armed: {
        timers: { FIRE: { at: "fireBy", after: RELAY_MS } },
        on: {
          FIRE: {
            to: "fired",
            effect: "fire",
            sends: [{ machine: "relay", event: "HOP", onRefused: "ignore" }],
          },
          PUSH: {
            to: "fired",
            effect: "fire",
            sends: [{ machine: "relay", event: "HOP", onRefused: "ignore" }],
          },
        },
      },
      idle: {
        on: {
          HOP: [
            { to: "armed", guard: "last", effect: "arm" },
            {
              to: "hopped",
              effect: "hop",
              sends: [{ machine: "relay", event: "HOP", onRefused: "ignore" }],
            },
          ],
        },
      },
      fired: {},
      hopped: {},
    },
  },
  {
    callers: { anyone: () => true },
    guards: { last: (_ctx, { row }) => !row.next },
    effects: {
      arm: async () => ({ kind: "armed" }),
      join: async () => ({ kind: "idle" }),
      fire: async () => ({ kind: "fired" }),
      hop: async () => ({ kind: "hopped" }),
    },
    links: { "relay.HOP": ({ row }) => (row.next ? [row.next] : []) },
  },
);
