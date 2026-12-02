import { machines } from "./machines";

// The app's builders, which the catalog makes from Convex's raw ones
// (convex/machines.ts). App code imports these, not the ones in
// ./_generated/server (a lint rule says so). Their `ctx.db` can't write an
// order's state or delete an order: a compile error, and an error at runtime.
// The only way to move an order is to send it an event.
//
// The internal ones' ctx also carries the internal brand, which purge and the
// operator's reads (failingTimers) need. Clients can't call internal functions.
export const { mutation, internalMutation, internalQuery } = machines;
