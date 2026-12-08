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

// A plain object of fields, as `defineTable` and `v.object` take: its type has no `kind`.
export const orderFields = { state: orderState, note: v.optional(v.string()) };
export const buildingFields = { kind: v.literal("building") };

// Unions built from an array: the type of `members` is an array, not a tuple.
export const listedState = v.union(...["open", "shipped"].map(() => v.object({ kind: v.literal("open") })));
export const countryCode = v.union(...["us", "ca"].map((code) => v.literal(code)));
