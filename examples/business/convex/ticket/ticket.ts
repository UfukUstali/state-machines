import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import type { Id } from "../_generated/dataModel";
import { hasRole, signedInAs } from "../lib/auth";
import schema from "../schema";

// A support ticket: three machines on one row. The lifecycle
// (`lifecycleState`) is what agents and customers move. The two SLA clocks
// have states the lifecycle's don't follow, so each is its own machine
// (`firstResponseState`, `resolutionState`), and the lifecycle tells them
// what happened with declared links to the row's own ID. A clock that has
// finished refuses the news, and the lifecycle's step stands (`onRefused:
// "ignore"`, recorded in its history), so `met` and `breached` are plain
// final states.
//
// The customer's OPEN starts all three. Each clock's start works out its
// due time from the row's priority, its timer's deadline (`dueAt`).

export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const FIRST_RESPONSE_MS = { urgent: HOUR, normal: 8 * HOUR } as const;
export const RESOLUTION_MS = { urgent: 4 * HOUR, normal: 3 * DAY } as const;
export const AUTO_CLOSE_MS = 7 * DAY;

// What the lifecycle tells the clocks. A finished clock refuses, and the step stands.
const responded = { machine: "firstResponse", event: "RESPONDED", onRefused: "ignore" } as const;
const pause = { machine: "resolution", event: "PAUSE", onRefused: "ignore" } as const;
const resume = { machine: "resolution", event: "RESUME", onRefused: "ignore" } as const;
const solved = { machine: "resolution", event: "SOLVED", onRefused: "ignore" } as const;
const reopened = { machine: "resolution", event: "REOPENED", onRefused: "ignore" } as const;
// SOLVE, from open, pending_customer and on_hold.
const solvable = { SOLVE: { to: "solved", effect: "solve", sends: [responded, solved], description: "An agent marks the ticket solved, which also counts as a reply; both SLA clocks stop." } } as const;
const addsReply = { CUSTOMER_REPLY: { description: "The customer adds a reply; the ticket stays where it is." } } as const;
// Every link goes to the same row.
const sameTicket = ({ id }: { id: Id<"tickets"> }) => id;

export const lifecycle = defineMachine(
  schema,
  {
    name: "lifecycle",
    table: "tickets",
    field: "lifecycleState",
    description: "A support ticket as agents and customers see it: open, waiting on the customer, on hold, solved, then closed a week after it was solved.",
    callers: {
      customer: "Only the ticket's customer can do that.",
      agent: "Only support agents can do that.",
    },
    events: {
      customer: { OPEN: {}, CUSTOMER_REPLY: {} },
      agent: { AGENT_REPLY: {}, ASK_CUSTOMER: {}, HOLD: { reason: v.string() }, RELEASE: {}, SOLVE: {} },
    },

    states: {
      start: { on: { OPEN: { to: "open", description: "A customer opens a support ticket." } } },
      open: {
        description: "The ticket is with the support team, for an agent to work on.",
        on: {
          AGENT_REPLY: { sends: [responded], description: "An agent replies to the customer; the ticket stays open, and the first response has been made." },
          ASK_CUSTOMER: { to: "pending_customer", effect: "ask", sends: [responded, pause], description: "An agent asks the customer for more information, which counts as a reply; the resolution clock stops while we wait." },
          HOLD: { to: "on_hold", effect: "hold", description: "An agent puts the ticket on hold, giving a reason; the resolution clock keeps running." },
          ...solvable,
          ...addsReply,
        },
      },
      pending_customer: {
        description: "An agent has asked the customer something and we are waiting for their answer; the resolution clock is stopped.",
        on: {
          CUSTOMER_REPLY: { to: "open", sends: [resume], description: "The customer answers, so the ticket is back with support and the resolution clock starts again." },
          ...solvable,
        },
      },
      on_hold: {
        description: "An agent has parked the ticket, giving a reason; the resolution clock keeps running.",
        on: { RELEASE: { to: "open", description: "An agent takes the ticket off hold and back into the queue." }, ...solvable, ...addsReply },
      },
      solved: {
        description: "An agent has solved the ticket; it closes itself after 7 days unless the customer replies.",
        timers: { AUTO_CLOSE: { at: "closesAt", after: AUTO_CLOSE_MS, description: "7 days have passed since the ticket was solved without the customer replying." } },
        on: {
          AUTO_CLOSE: { to: "closed", effect: "close", description: "The customer didn't come back within a week, so the ticket closes for good." },
          CUSTOMER_REPLY: { to: "open", sends: [reopened], description: "The customer replies to a solved ticket, which reopens it and starts the resolution clock again." },
        },
      },
      closed: { description: "The ticket is finished; nothing more happens to it." },
    },
  },
  {
    callers: { customer: signedInAs("customerId"), agent: hasRole("agent") },
    effects: {
      ask: async () => ({ kind: "pending_customer", askedAt: Date.now() }),
      hold: async (_ctx, { event }) => ({ kind: "on_hold", reason: event.reason }),
      // Solving is a public reply too. The library sets closesAt from AUTO_CLOSE's `after`.
      solve: async () => ({ kind: "solved", solvedAt: Date.now() }),
      close: async () => ({ kind: "closed", closedAt: Date.now() }),
    },
    links: {
      "firstResponse.RESPONDED": sameTicket,
      "resolution.PAUSE": sameTicket,
      "resolution.RESUME": sameTicket,
      "resolution.SOLVED": sameTicket,
      "resolution.REOPENED": sameTicket,
    },
  },
);

// The first-response clock: due from the moment the ticket opens.
export const firstResponse = defineMachine(
  schema,
  {
    name: "firstResponse",
    table: "tickets",
    field: "firstResponseState",
    description: "The first-response SLA clock: an agent must reply within an hour of an urgent ticket opening, or 8 hours of a normal one.",
    // Only to be born: a row's machines all take its first event.
    callers: { customer: "Only the ticket's customer can do that." },
    events: { customer: { OPEN: {} }, lifecycle: { RESPONDED: {} } },
    states: {
      start: { on: { OPEN: { to: "due", effect: "startClock", description: "The customer opens a ticket, which starts the clock for the first reply: 1 hour if urgent, 8 hours if normal." } } },
      due: {
        description: "Nobody from support has replied yet, and the clock is running.",
        timers: { MISSED: { at: "dueAt", description: "The first-reply deadline for the ticket's priority has passed." } },
        on: {
          RESPONDED: { to: "met", effect: "meet", description: "An agent replied, asked the customer something, or solved the ticket in time." },
          MISSED: { to: "breached", effect: "breach", description: "The deadline passed with no reply from support, so the SLA is broken." },
        },
      },
      met: { description: "Support replied within the deadline." },
      breached: { description: "Support didn't reply in time; a reply now doesn't change that." },
    },
  },
  {
    callers: { customer: signedInAs("customerId") },
    effects: {
      startClock: async (_ctx, { row }) => ({ kind: "due", dueAt: Date.now() + FIRST_RESPONSE_MS[row.priority] }),
      meet: async () => ({ kind: "met", respondedAt: Date.now() }),
      breach: async () => ({ kind: "breached", breachedAt: Date.now() }),
    },
  },
);

// The resolution clock: it stops while the ticket waits on the customer and
// starts again with what was left. Solving stops it for good, unless the
// customer reopens the ticket.
export const resolution = defineMachine(
  schema,
  {
    name: "resolution",
    table: "tickets",
    field: "resolutionState",
    description: "The resolution SLA clock: the ticket must be solved within 4 hours if urgent or 3 days if normal, not counting time spent waiting on the customer.",
    callers: { customer: "Only the ticket's customer can do that." },
    events: { customer: { OPEN: {} }, lifecycle: { PAUSE: {}, RESUME: {}, SOLVED: {}, REOPENED: {} } },
    states: {
      start: { on: { OPEN: { to: "running", effect: "startClock", description: "The customer opens a ticket, which starts the clock to solve it: 4 hours if urgent, 3 days if normal." } } },
      running: {
        description: "The ticket is being worked on and the time to solve it is counting down.",
        timers: { MISSED: { at: "dueAt", description: "The time allowed to solve the ticket has run out." } },
        on: {
          PAUSE: { to: "paused", effect: "pause", description: "Support is waiting on the customer, so the clock stops and keeps the time that was left." },
          SOLVED: { to: "met", effect: "meet", description: "The ticket was solved in time." },
          MISSED: { to: "breached", effect: "breach", description: "The ticket wasn't solved in time, so the SLA is broken." },
        },
      },
      paused: {
        description: "The clock is stopped while support waits on the customer; time spent waiting doesn't count.",
        on: {
          RESUME: { to: "running", effect: "resume", description: "The customer answered, so the clock starts again with the time that was left." },
          SOLVED: { to: "met", effect: "meet", description: "The ticket was solved while the clock was stopped, so it counts as in time." },
        },
      },
      met: { description: "The ticket was solved in time; the clock is stopped with the time that was left, in case the customer reopens it.", on: { REOPENED: { to: "running", effect: "resume", description: "The customer reopened the solved ticket, so the clock starts again with the time that was left." } } },
      // Missed is missed: the lifecycle's later news is refused.
      breached: { description: "The ticket wasn't solved in time; nothing that happens to it later changes that." },
    },
  },
  {
    callers: { customer: signedInAs("customerId") },
    effects: {
      startClock: async (_ctx, { row }) => ({ kind: "running", dueAt: Date.now() + RESOLUTION_MS[row.priority] }),
      pause: async (_ctx, { state }) => ({ kind: "paused", remainingMs: Math.max(0, state.dueAt - Date.now()) }),
      resume: async (_ctx, { state }) => ({ kind: "running", dueAt: Date.now() + state.remainingMs }),
      meet: async (_ctx, { state }) => ({
        kind: "met",
        remainingMs: state.kind === "running" ? Math.max(0, state.dueAt - Date.now()) : state.remainingMs,
      }),
      breach: async () => ({ kind: "breached", breachedAt: Date.now() }),
    },
  },
);
