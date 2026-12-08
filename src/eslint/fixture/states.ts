import { v } from "convex/values";

// A state union in another module, for the type-aware cases: only its type
// tells a schema file that imports it that it's a state union.
export const orderState = v.union(
  v.object({ kind: v.literal("open") }),
  v.object({ kind: v.literal("shipped"), trackingCode: v.string() }),
);

// Whole rows in another module: a schema file that imports one has no node for
// any of its fields.
export const orderRow = v.object({ state: orderState, note: v.optional(v.string()) });
export const draftRow = v.object({ state: v.optional(orderState) });
