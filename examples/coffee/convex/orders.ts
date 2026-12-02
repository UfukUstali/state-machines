import { v } from "convex/values";
import { query } from "./_generated/server";
import { mutation } from "./functions";
import { order } from "./order";

// The shop's own functions. Each is one mutation that sends one event: the
// order machine decides whether it's allowed, and a refusal comes back as a
// result, with the order as it was.

export const place = mutation({
  args: { customer: v.string() },
  returns: order.results.create,
  handler: async (ctx, { customer }) => await order.create(ctx, { customer }, { type: "PLACE" }),
});

export const addShot = mutation({
  args: { orderId: v.id("orders") },
  returns: order.results.send,
  handler: async (ctx, { orderId }) => await order.send(ctx, orderId, { type: "ADD_SHOT" }),
});

export const cancel = mutation({
  args: { orderId: v.id("orders") },
  returns: order.results.send,
  handler: async (ctx, { orderId }) => await order.send(ctx, orderId, { type: "CANCEL" }),
});

export const start = mutation({
  args: { orderId: v.id("orders"), barista: v.string() },
  returns: order.results.send,
  handler: async (ctx, { orderId, barista }) => await order.send(ctx, orderId, { type: "START", barista }),
});

export const collect = mutation({
  args: { orderId: v.id("orders") },
  returns: order.results.send,
  handler: async (ctx, { orderId }) => await order.send(ctx, orderId, { type: "COLLECT" }),
});

// What can happen to an order next, and why not, with its pending timer.
// Reactive: a page showing it updates as the order moves.
export const nextSteps = query({
  args: { orderId: v.id("orders") },
  returns: order.results.inspect,
  handler: async (ctx, { orderId }) => await order.inspect(ctx, orderId),
});
