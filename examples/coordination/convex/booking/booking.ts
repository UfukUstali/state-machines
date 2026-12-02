import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import type { Id } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";
import schema from "../schema";

// Scenario 1. A booking holds a place in a slot for 10 minutes, is paid for,
// checked in and completed (or a no-show, or cancelled). A full slot puts it
// on the waitlist, and a place that comes free is offered to the first in
// line for 15 minutes.
//
// A booking is born by REQUEST, and the start's guards pick held or
// waitlisted. Capacity is a guard over a count of other rows. That's safe
// under concurrency because a Convex mutation is serializable: two REQUESTs
// that both counted the same index range conflict, and one retries.
//
// Offering a freed place is a declared link: a step that frees one (a cancel
// from a place-taking state, or a hold or offer running out) sends OFFER, and
// the library finds the first in line once the step is saved. OFFER's guards
// decide, and a refusal is a real outcome, so each send says
// `onRefused: "ignore"`: with the slot's capacity lowered, a place that came
// free isn't free, and rollback would undo the cancel, or leave a
// lapsing hold's timer failing for good (booking.test.ts).

export const HOLD_MS = 10 * 60_000;
export const OFFER_MS = 15 * 60_000;
/** States that take one of the slot's places. An offer keeps its place for its customer. */
export const TAKES_A_PLACE = ["held", "offered", "confirmed", "checked_in"] as const;

const offer = { machine: "booking", event: "OFFER", onRefused: "ignore" } as const;
const cancel = { to: "cancelled", effect: "cancel", sends: [offer], description: "The customer cancels; the place they had comes free for the first booking on the waitlist, and a paid booking is refunded." } as const;

export const booking = defineMachine(
  schema,
  {
    name: "booking",
    table: "bookings",
    description: "A customer's booking for one place in a time slot: held while they pay, or put on a waitlist when the slot is full, then checked in and completed at the front desk.",
    callers: {
      customer: "Only the customer who made this booking can do that.",
      desk: "Only the front desk can do that.",
    },
    events: {
      customer: { REQUEST: {}, CANCEL: {} },
      desk: { CHECK_IN: {}, COMPLETE: {}, NO_SHOW: {} },
      // The payment provider's webhook, through an internalMutation.
      server: { PAY: { paymentId: v.string() } },
      // From the booking whose step freed a place.
      booking: { OFFER: {} },
    },
    guards: {
      placeFree: "The slot is full.",
      nobodyWaiting: "Others are already waiting for a place in this slot.",
      firstInLine: "Someone joined the waitlist before this booking.",
      slotStarted: "The slot hasn't started yet.",
    },
    states: {
      start: {
        on: {
          // The first transition whose guards pass wins.
          REQUEST: [
            { to: "held", guard: ["placeFree", "nobodyWaiting"], description: "The customer asks for a place; one is free and nobody is waiting ahead of them, so it's held while they pay." },
            { to: "waitlisted", effect: "joinWaitlist", description: "The customer asks for a place, but the slot is full or others are already waiting, so the booking joins the back of the waitlist." },
          ],
        },
      },
      held: {
        description: "A place is held for this customer for 10 minutes while they pay.",
        timers: { HOLD_LAPSED: { at: "holdUntil", after: HOLD_MS, description: "Ten minutes have passed since the place was held and the customer still hasn't paid." } },
        on: {
          PAY: { to: "confirmed", effect: "confirm", description: "The payment provider reports that the customer paid, so the place is theirs." },
          HOLD_LAPSED: { to: "expired", effect: "lapse", sends: [offer], description: "The customer didn't pay in time; the hold ends and the place is offered to the first booking on the waitlist." },
          CANCEL: cancel,
        },
      },
      waitlisted: {
        description: "The slot was full, so the booking waits in line for a place; the first to join is the first offered one.",
        on: {
          // Only a booking sends it, and the link picked this one. The guards
          // say the same again, so a sender's mistake can't overbook or jump the line.
          OFFER: { to: "offered", guard: ["placeFree", "firstInLine"], effect: "offerPlace", description: "A place has come free and this booking is first in line, so the place is offered to it." },
          CANCEL: { to: "cancelled", effect: "cancel", description: "The customer leaves the waitlist; they had no place, so nobody else is offered one." },
        },
      },
      offered: {
        description: "A place came free and is kept for this customer for 15 minutes while they pay.",
        timers: { OFFER_LAPSED: { at: "offerUntil", after: OFFER_MS, description: "Fifteen minutes have passed since the place was offered and the customer still hasn't paid." } },
        on: {
          PAY: { to: "confirmed", effect: "confirm", description: "The payment provider reports that the customer paid for the offered place, so it's theirs." },
          OFFER_LAPSED: { to: "expired", effect: "lapse", sends: [offer], description: "The customer didn't take up the offer in time; the place passes to the next booking in line." },
          CANCEL: cancel,
        },
      },
      confirmed: {
        description: "Paid for; the place is the customer's until they turn up or cancel.",
        on: {
          CHECK_IN: { to: "checked_in", effect: "checkIn", description: "The customer arrives and the front desk checks them in." },
          NO_SHOW: { to: "no_show", guard: "slotStarted", effect: "markNoShow", description: "The slot has started without the customer, so the front desk marks them as not having turned up." },
          CANCEL: cancel,
        },
      },
      checked_in: {
        description: "The customer has arrived and is using their place.",
        on: { COMPLETE: { to: "completed", effect: "complete", description: "The front desk marks the visit as finished." } },
      },
      completed: { description: "The customer came and the visit is over." },
      no_show: { description: "The customer paid but didn't turn up for the slot." },
      cancelled: { description: "The customer cancelled; only a paid booking got money back." },
      expired: { description: "The hold or the offer ran out before the customer paid." },
    },
  },
  {
    callers: {
      customer: async (ctx, { row }) => (await ctx.auth.getUserIdentity())?.subject === row.customer,
      desk: async (ctx) => (await ctx.auth.getUserIdentity())?.role === "desk",
    },
    guards: {
      // Neither a new nor a waitlisted booking takes a place, so the count
      // doesn't include the one asking.
      placeFree: async (ctx, { row }) => {
        const slot = (await ctx.db.get("slots", row.slotId))!;
        return (await placesTaken(ctx.db, row.slotId)) < slot.capacity;
      },
      nobodyWaiting: async (ctx, { row }) => (await firstWaitlisted(ctx.db, row.slotId)) === null,
      firstInLine: async (ctx, { id, row }) => (await firstWaitlisted(ctx.db, row.slotId))?._id === id,
      // Time in a guard: right in a mutation, but a query's inspect won't
      // re-run when the slot starts, only when something it read changes.
      slotStarted: async (ctx, { row }) => Date.now() >= (await ctx.db.get("slots", row.slotId))!.startsAt,
    },
    // Each returns the whole state it enters.
    effects: {
      joinWaitlist: async () => ({ kind: "waitlisted", joinedAt: Date.now() }),
      offerPlace: async () => ({ kind: "offered", offeredAt: Date.now() }),
      confirm: async (ctx, { row, event }) => ({
        kind: "confirmed",
        paymentId: event.paymentId,
        paid: (await ctx.db.get("slots", row.slotId))!.price,
      }),
      checkIn: async (_ctx, { state }) => ({ kind: "checked_in", paymentId: state.paymentId, checkedInAt: Date.now() }),
      complete: async (_ctx, { state }) => ({ kind: "completed", paymentId: state.paymentId, completedAt: Date.now() }),
      markNoShow: async (_ctx, { state }) => ({ kind: "no_show", paymentId: state.paymentId, markedAt: Date.now() }),
      cancel: async (_ctx, { state }) => ({ kind: "cancelled", refunded: state.kind === "confirmed" ? state.paid : 0, cancelledAt: Date.now() }),
      // Both timers: the event says which ran out.
      lapse: async (_ctx, { event }) => ({ kind: "expired", lapsed: event.type === "HOLD_LAPSED" ? "hold" : "offer" }),
    },
    // Runs once the step is saved, so the line it reads no longer has this
    // booking's place in it.
    links: {
      "booking.OFFER": async ({ db, row }) => (await firstWaitlisted(db, row.slotId))?._id ?? [],
    },
  },
);

export async function placesTaken(db: DatabaseReader, slotId: Id<"slots">) {
  let taken = 0;
  for (const kind of TAKES_A_PLACE)
    taken += (
      await db
        .query("bookings")
        .withIndex("by_slot_state", (q) => q.eq("slotId", slotId).eq("state.kind", kind))
        .collect()
    ).length;
  return taken;
}

export async function firstWaitlisted(db: DatabaseReader, slotId: Id<"slots">) {
  return await db
    .query("bookings")
    .withIndex("by_slot_state", (q) => q.eq("slotId", slotId).eq("state.kind", "waitlisted"))
    .first();
}
