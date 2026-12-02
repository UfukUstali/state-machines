import { v } from "convex/values";
import { mutation } from "./functions";

// The direct state writes an agent might reach for, through the app's
// guarded `mutation` (functions.ts), for the tests. Each is a compile error
// without the cast (scenarios.check.ts proves a few); this checks the runtime
// guard catches them anyway. Two dots in the name, so none of this deploys.

type Writer = { patch: (table: string, id: string, value: Record<string, unknown>) => Promise<void> };

export const patch = mutation({
  args: { table: v.string(), id: v.string(), value: v.any() },
  handler: async (ctx, { table, id, value }) => {
    await (ctx.db as unknown as Writer).patch(table, id, value);
  },
});

// Deliberately mistaken public endpoints. Their ctx never carries the
// internal brand, even when a cast hides the type error.
import { internalMutation } from "./functions";
import { kyc } from "./kyc/kyc";
import { onboarding } from "./kyc/parallel";
import { player } from "./lobby/player";
import { post } from "./publishing/post";

export const approveUser = mutation({
  args: { id: v.id("users"), inquiryId: v.string() },
  handler: (ctx, { id, inquiryId }) => {
    const { send } = kyc;
    return send(ctx, id, { type: "IDENTITY_APPROVED", inquiryId } as never);
  },
});
export const approveMember = mutation({
  args: { id: v.id("members"), inquiryId: v.string() },
  handler: (ctx, { id, inquiryId }) => onboarding.send(ctx, id, { type: "IDENTITY_APPROVED", inquiryId } as never),
});
export const publicPurge = mutation({
  args: { id: v.id("posts") },
  handler: (ctx, { id }) => post.purge(ctx as never, id, { force: true }),
});
export const purgePost = internalMutation({
  args: { id: v.id("posts"), force: v.optional(v.boolean()) },
  handler: (ctx, { id, force }) => post.purge(ctx, id, { force }),
});
export const suspendFromInternal = internalMutation({
  args: { id: v.id("users") },
  handler: (ctx, { id }) => kyc.send(ctx, id, { type: "SUSPEND", reason: "Internal code still needs the admin role." }),
});
export const caughtLeave = mutation({
  args: { id: v.id("players") },
  handler: async (ctx, { id }) => {
    try {
      await player.send(ctx, id, { type: "LEAVE" });
    } catch {
      // The builder rethrows, so the player's half-step can't commit.
    }
    await ctx.db.patch("players", id, { name: "Partial commit" });
    return "caught";
  },
});

// Cast past the operator types to check the runtime boundary too.
import { machines } from "./machines";
const operators = ["deliver", "timerWork", "timerRun", "failingTimers", "retryTimers", "wakeTimers", "prune"] as const;
export const publicOperator = mutation({
  args: { operation: v.union(...operators.map((operation) => v.literal(operation))) },
  handler: async (ctx, { operation }) => {
    const as = ctx as never;
    if (operation === "prune") return await machines.pruneHistory(as, { before: 0 });
    if (operation === "timerWork") return await machines.timerWork(as, {} as never);
    if (operation === "timerRun") return await machines.timerRun(as, { items: [], stale: [] } as never);
    if (operation === "failingTimers") return await machines.failingTimers(as);
    if (operation === "retryTimers") return await machines.retryTimers(as, { machine: "booking" });
    if (operation === "wakeTimers") return await machines.wakeTimers(as);
    return await machines.deliver(as, { machine: "booking", id: "unused", event: "HOLD_LAPSED", dueAt: 0 });
  },
});
