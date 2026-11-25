import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation } from "./functions";

// The docs site's playground runs this example on a public deployment, where
// anyone can send events and create rows. With DEMO_RESET=1, every hour it
// starts again from the seed's spread and keeps a day of history. Elsewhere
// this does nothing.
//   npx convex env set DEMO_RESET 1
declare const process: { env: Record<string, string | undefined> };
export const refresh = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (process.env.DEMO_RESET !== "1") return null;
    await ctx.scheduler.runAfter(0, internal.seed.reset, {});
    await ctx.scheduler.runAfter(5_000, internal.seed.spread, {});
    await ctx.scheduler.runAfter(10_000, internal.machines.pruneHistory, { before: Date.now() - 24 * 60 * 60 * 1000 });
    return null;
  },
});
