import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import type { Doc, Id } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";
import type { MutationCtx } from "../functions";
import schema from "../schema";

// Scenario 5. One driver's offer at a time, then pickup, delivery or return.
// A timeout and a decline take the same guarded list: offer to the next
// free driver, or wait. Drivers' availability is ordinary app data.
//
// Moving the `at` deadline gives each offer a fresh countdown: a step that
// stays in `offered` wouldn't restart an `after` timer.

export const OFFER_MS = 30_000;
const freed = [{ machine: "delivery", event: "DRIVER_FREE", onRefused: "ignore" }] as const;

export const delivery = defineMachine(
  schema,
  {
    name: "delivery",
    history: false,
    table: "deliveries",
    description: "An order on its way from the shop to the door: offered to one free driver at a time until someone accepts, then picked up and delivered, or brought back.",
    callers: { driver: "Only the driver holding this delivery can do that." },
    events: {
      driver: { ACCEPT: {}, DECLINE: {}, PICK_UP: { lat: v.number(), lng: v.number() }, DELIVER: {}, FAIL: { reason: v.string() }, RETURN: {} },
      // Only dispatch endpoints offer an order. These aren't driver's events.
      server: { CREATE: {}, OFFER: {} },
      delivery: { DRIVER_FREE: {} },
    },
    guards: { driverFree: "No driver is free who hasn't already passed on it." },
    states: {
      start: { on: { CREATE: { to: "ready_for_pickup", effect: "ready", description: "Dispatch creates the delivery for a new order, and it waits for a driver." } } },
      ready_for_pickup: {
        description: "No driver has the order yet, and nobody is free who hasn't already passed on it.",
        on: {
          OFFER: { to: "offered", guard: "driverFree", effect: "offerToNext", description: "Dispatch looks for a driver, for a new order or when a new driver joins, and offers the order to the next free one who hasn't passed on it." },
          DRIVER_FREE: { to: "offered", guard: "driverFree", effect: "offerToNext", description: "A driver has just finished another job, so the order is offered to the next free driver who hasn't passed on it." },
        },
      },
      offered: {
        description: "One driver has 30 seconds to accept the order.",
        timers: { NO_ANSWER: { at: "expiresAt", description: "The driver's 30 seconds to answer the offer are up." } },
        on: {
          ACCEPT: { to: "assigned", effect: "assign", description: "The driver accepts, so the order is theirs and they're no longer free for other orders." },
          DECLINE: [
            { guard: "driverFree", effect: "offerToNext", description: "The driver passes, so the order is offered to the next free driver who hasn't passed on it, with a fresh 30 seconds." },
            { to: "ready_for_pickup", effect: "passOn", description: "The driver passes and nobody else is free who hasn't, so the order waits for a driver." },
          ],
          NO_ANSWER: [
            { guard: "driverFree", effect: "offerToNext", description: "The driver didn't answer in time, which counts as passing, so the order is offered to the next free driver with a fresh 30 seconds." },
            { to: "ready_for_pickup", effect: "passOn", description: "The driver didn't answer in time and nobody else is free who hasn't passed, so the order waits for a driver." },
          ],
        },
      },
      assigned: {
        description: "A driver has accepted the order and is on the way to collect it.",
        on: { PICK_UP: { to: "picked_up", effect: "pickUp", description: "The driver collects the order from the shop, and their position starts being tracked." } },
      },
      picked_up: {
        description: "The driver is on the road with the order.",
        on: {
          DELIVER: { to: "delivered", effect: "deliver", sends: freed, description: "The driver hands the order over at the door; they're free again, so the oldest waiting order they haven't passed on is offered." },
          FAIL: { to: "failed_delivery", effect: "fail", description: "The driver couldn't deliver the order, and says why." },
        },
      },
      failed_delivery: {
        description: "The delivery failed; the driver still has the order and has to bring it back.",
        on: { RETURN: { to: "returned", effect: "giveBack", sends: freed, description: "The driver brings the order back to the shop; they're free again, so the oldest waiting order they haven't passed on is offered." } },
      },
      delivered: { description: "The order reached the customer." },
      returned: { description: "The order couldn't be delivered and is back at the shop." },
    },
  },
  {
    callers: {
      // Callers get the subject ID, but row is still typed as birth fields.
      // Read the current state once to check who holds this delivery.
      driver: async (ctx, { id }) => {
        const current = id && (await ctx.db.get("deliveries", id));
        return !!current && "driver" in current.state && (await ctx.auth.getUserIdentity())?.subject === current.state.driver;
      },
    },
    guards: { driverFree: async (ctx, { state }) => (await nextDriver(ctx.db, passedOn(state))) !== null },
    effects: {
      ready: async () => ({ kind: "ready_for_pickup", passedOn: [] }),
      offerToNext: async (ctx, { state }) => ({
        kind: "offered",
        driver: (await nextDriver(ctx.db, passedOn(state)))!._id,
        passedOn: passedOn(state),
        expiresAt: Date.now() + OFFER_MS,
      }),
      passOn: async (_ctx, { state }) => ({ kind: "ready_for_pickup", passedOn: passedOn(state) }),
      assign: async (ctx, { state }) => {
        await ctx.db.patch("drivers", state.driver, { available: false });
        return { kind: "assigned", driver: state.driver };
      },
      pickUp: async (ctx, { id, state, event }) => {
        await track(ctx, id, event.lat, event.lng);
        return { kind: "picked_up", driver: state.driver, pickedUpAt: Date.now() };
      },
      deliver: async (ctx, { state }) => {
        await ctx.db.patch("drivers", state.driver, { available: true });
        return { kind: "delivered", driver: state.driver, deliveredAt: Date.now() };
      },
      fail: async (_ctx, { state, event }) => ({ kind: "failed_delivery", driver: state.driver, reason: event.reason }),
      giveBack: async (ctx, { state }) => {
        await ctx.db.patch("drivers", state.driver, { available: true });
        return { kind: "returned", returnedAt: Date.now() };
      },
    },
    links: {
      // The driver is already free and this delivery is saved. If there's
      // no eligible waiting order the declaration sends to nobody.
      "delivery.DRIVER_FREE": async ({ db, state }) =>
        (await waiting(db)).find((item) => item.state.kind === "ready_for_pickup" && !item.state.passedOn.includes(state.driver))?._id ?? [],
    },
  },
);

type Waiting = Extract<Doc<"deliveries">["state"], { kind: "ready_for_pickup" | "offered" }>;
/** Who's passed on it, counting the driver it's offered to now. */
const passedOn = (state: Waiting) => (state.kind === "offered" ? [...state.passedOn, state.driver] : state.passedOn);

// Choosing an offer reads the driver's other offers. Convex's conflict
// detection retries concurrent choices, so one driver never holds two.
export async function nextDriver(db: DatabaseReader, passed: readonly Id<"drivers">[]) {
  for await (const driver of db.query("drivers").withIndex("by_available", (q) => q.eq("available", true))) {
    if (passed.includes(driver._id)) continue;
    const holding = await db
      .query("deliveries")
      .withIndex("by_state_driver", (q) => q.eq("state.kind", "offered").eq("state.driver", driver._id))
      .first();
    if (!holding) return driver;
  }
  return null;
}

/** Deliveries nobody has, oldest first. The 20-row bound is a demo limit. */
export async function waiting(db: DatabaseReader) {
  return await db.query("deliveries").withIndex("by_state_driver", (q) => q.eq("state.kind", "ready_for_pickup")).take(20);
}

/** A ping writes its own row and never touches the delivery. */
export async function track(ctx: MutationCtx, deliveryId: Id<"deliveries">, lat: number, lng: number) {
  const at = Date.now();
  const row = await ctx.db.query("driverLocations").withIndex("by_delivery", (q) => q.eq("deliveryId", deliveryId)).unique();
  if (row) await ctx.db.patch("driverLocations", row._id, { lat, lng, at });
  else await ctx.db.insert("driverLocations", { deliveryId, lat, lng, at });
}
