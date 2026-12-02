import { machines } from "./machines";

// The app's mutation builders, whose ctx.db can't write a machine's state.
export const { mutation, internalMutation, internalQuery } = machines;
