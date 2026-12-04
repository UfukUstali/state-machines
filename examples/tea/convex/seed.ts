import { v } from "convex/values";
import { internal } from "./_generated/api";
// eslint-disable-next-line no-restricted-imports -- the seed puts orders straight into states only a timer reaches, which the guarded builders refuse
import { internalMutation as rawInternalMutation } from "./_generated/server";
import { internalMutation } from "./functions";
import { COLLECT_WITHIN_MS, order } from "./order";

// Made-up orders in every state, for the viewer and the docs site's playground.
//   npx convex run seed:seed
//
// The ones still moving get there by the machine's own events, so their
// history and deadlines are real: two waiting (Noah added three sugars), two
// steeping, and one cancelled. The ones past a timer (ready, collected,
// refunded because nobody started it, cold) are written straight in, as
// an import would. That's a raw write of a deadline, so it wakes the timers'
// loop after, which any code that writes deadlines itself does.
export const seed = rawInternalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    if (await ctx.db.query("orders").first()) return null;
    const place = async (customer: string) => {
      const placed = await order.create(ctx, { customer }, { type: "PLACE" });
      if (placed.status !== "done") throw new Error(`Couldn't place ${customer}'s order: ${placed.reasons.join(" ")}`);
      return placed.id;
    };
    const send = async (id: Awaited<ReturnType<typeof place>>, event: Parameters<typeof order.send>[2]) => {
      const sent = await order.send(ctx, id, event);
      if (sent.status !== "done") throw new Error(`The seed's ${event.type} was refused: ${sent.reasons.join(" ")}`);
    };

    await place("Ava");
    const noah = await place("Noah");
    await send(noah, { type: "ADD_SUGAR" });
    await send(noah, { type: "ADD_SUGAR" });
    await send(noah, { type: "ADD_SUGAR" });
    const mia = await place("Mia");
    await send(mia, { type: "ADD_SUGAR" });
    await send(mia, { type: "START", madeBy: "Sam" });
    await send(await place("Leo"), { type: "START", madeBy: "Priya" });
    await send(await place("Ruby"), { type: "CANCEL" });

    const now = Date.now();
    const minutes = (n: number) => n * 60_000;
    const written = [
      { customer: "Zoe", state: { kind: "ready", readyAt: now - minutes(4), collectBy: now - minutes(4) + COLLECT_WITHIN_MS } },
      { customer: "Omar", state: { kind: "ready", readyAt: now - minutes(1), collectBy: now - minutes(1) + COLLECT_WITHIN_MS } },
      { customer: "Ivy", state: { kind: "collected", collectedAt: now - minutes(12) } },
      { customer: "Ben", state: { kind: "collected", collectedAt: now - minutes(9) } },
      { customer: "Kai", state: { kind: "refunded", reason: "Nobody started it." } },
      { customer: "Ella", state: { kind: "cold" } },
    ] as const;
    // eslint-disable-next-line machines/no-direct-state-writes -- seed rows in states only a timer reaches; the loop is woken below
    for (const row of written) await ctx.db.insert("orders", row);
    await ctx.scheduler.runAfter(0, internal.machines.wakeTimerLoop, {});
    return null;
  },
});

// Removes every order, through the machine, so their deadlines go with them.
// History stays, ending with each order's purge. Local use and the
// playground's reset only.
export const reset = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    for (const row of await ctx.db.query("orders").take(500)) await order.purge(ctx, row._id, { force: true });
    return null;
  },
});
