import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
// eslint-disable-next-line no-restricted-imports -- skipping a wait writes a deadline straight into an order's state, which the guarded builders refuse
import { internalMutation as rawInternalMutation } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation, mutation } from "./functions";
import { order } from "./order";

// The docs site's playground buttons: place an order, make the next move,
// skip a wait, remove an order, clear the finished ones, start again. They're
// public, as the playground's page calls them, and each does nothing unless
// the deployment is a playground (DEMO_RESET=1, demo.ts). Each answers with a
// short sentence the page shows. The orders move by the machine's own events;
// only skipping a wait writes a deadline straight in (dueNow, below), and
// removing goes through order.purge.
//
// Anyone on the internet can call these, so each reads a bounded number of
// rows, stores no text from the caller, and keeps the shop under its cap
// (MACHINES_VIEWER_MAX_ROWS).

// A button's ctx: the guarded mutation's, whose db reads like a query's.
type Reader = Pick<QueryCtx, "db">;
type Writer = Omit<MutationCtx, "db"> & Reader;

declare const process: { env: Record<string, string | undefined> };
export const isPlayground = () => process.env.DEMO_RESET === "1";

/** What every button answers: whether it changed anything, and what happened, in a sentence. */
const said = v.object({ ok: v.boolean(), said: v.string(), orderId: v.optional(v.id("orders")) });
type Said = { ok: boolean; said: string; orderId?: Id<"orders"> };
const OFF: Said = { ok: false, said: "This deployment isn't a playground, so its buttons do nothing here." };

/** The most rows any button reads, and the shop's size when MACHINES_VIEWER_MAX_ROWS isn't set. */
const MOST = 200;
const cap = () => {
  const most = Number(process.env.MACHINES_VIEWER_MAX_ROWS);
  return Number.isFinite(most) && most > 0 ? Math.min(most, MOST) : MOST;
};

/** Made-up customers, none of them the seed's, in the order they're picked. */
export const CUSTOMERS = ["Tess", "Finn", "Nora", "Eli", "Maya", "Jude", "Iris", "Otto", "Lena", "Theo", "Rosa", "Arlo", "Cleo", "Hugo", "June", "Milo", "Zara", "Ezra", "Lila", "Remy"];
/** Who starts an order: the next one along, by how many are steeping. */
export const STAFF = ["Sam", "Priya", "Jo"];
const FINISHED = ["collected", "refunded", "cold"] as const;

// The deadline an order is waiting on, if any, and what happens when it passes.
function waitOf(row: Doc<"orders">) {
  const { state, customer } = row;
  if (state.kind === "waiting") return { dueAt: state.startBy, then: `Skipped ${customer}'s wait to be started: nobody started it, so it's refunded in a moment.` };
  if (state.kind === "steeping") return { dueAt: state.steepUntil, then: `Skipped ${customer}'s steeping: it goes on the counter in a moment.` };
  if (state.kind === "ready") return { dueAt: state.collectBy, then: `Skipped ${customer}'s wait on the counter: it goes cold in a moment.` };
  return null;
}

const orderOf = async (ctx: Reader, id: string) => {
  const normal = ctx.db.normalizeId("orders", id);
  return normal && (await ctx.db.get("orders", normal));
};

/** The oldest order in a final state, by when it was placed. */
async function oldestFinished(ctx: Reader) {
  const firsts = await Promise.all(FINISHED.map((kind) => ctx.db.query("orders").withIndex("by_state_startBy", (q) => q.eq("state.kind", kind)).first()));
  return firsts.filter((row) => row !== null).sort((a, b) => a._creationTime - b._creationTime)[0] ?? null;
}

async function placeOne(ctx: Writer): Promise<Said> {
  const most = cap();
  const rows = await ctx.db.query("orders").take(most);
  let made: Doc<"orders"> | null = null;
  if (rows.length >= most) {
    made = await oldestFinished(ctx);
    if (!made) return { ok: false, said: `The shop is full at ${most} orders, and none are finished to make room. Remove one first.` };
    await ctx.runMutation(internal.playground.purge, { ids: [made._id] });
  }
  const inUse = new Set(rows.filter((row) => row._id !== made?._id).map((row) => row.customer));
  const customer = CUSTOMERS.find((name) => !inUse.has(name)) ?? CUSTOMERS[rows.length % CUSTOMERS.length];
  const placed = await order.tryCreate(ctx, { customer }, { type: "PLACE" });
  if (placed.status !== "done") return { ok: false, said: `Couldn't place an order: ${placed.reasons.join(" ")}` };
  const room = made ? `, after clearing ${made.customer}'s ${made.state.kind} order to make room` : "";
  return { ok: true, said: `Placed an order for ${customer}${room}.`, orderId: placed.id };
}

/** A new order, for a made-up customer. A full shop first loses its oldest finished order. */
export const place = mutation({
  args: {},
  returns: said,
  handler: async (ctx): Promise<Said> => (isPlayground() ? await placeOne(ctx) : OFF),
});

/** One move, as the right role: hand over the order ready longest, else start the one waiting longest, else place one. */
export const nextMove = mutation({
  args: {},
  returns: said,
  handler: async (ctx): Promise<Said> => {
    if (!isPlayground()) return OFF;
    // Ready longest is the soonest to go cold, and waiting longest the soonest to be refunded.
    const ready = await ctx.db.query("orders").withIndex("by_state_collectBy", (q) => q.eq("state.kind", "ready")).first();
    if (ready) {
      const sent = await order.trySend(ctx, ready._id, { type: "COLLECT" });
      return sent.status === "done" ? { ok: true, said: `${ready.customer} collected their tea.`, orderId: ready._id } : { ok: false, said: sent.reasons.join(" ") };
    }
    const waiting = await ctx.db.query("orders").withIndex("by_state_startBy", (q) => q.eq("state.kind", "waiting")).first();
    if (waiting) {
      const busy = (await ctx.db.query("orders").withIndex("by_state_steepUntil", (q) => q.eq("state.kind", "steeping")).take(STAFF.length)).length;
      const madeBy = STAFF[busy % STAFF.length];
      const sent = await order.trySend(ctx, waiting._id, { type: "START", madeBy });
      return sent.status === "done" ? { ok: true, said: `${madeBy} started ${waiting.customer}'s tea.`, orderId: waiting._id } : { ok: false, said: sent.reasons.join(" ") };
    }
    return await placeOne(ctx);
  },
});

/** Brings an order's deadline to now, so its timer fires within a second or two: the given order's, or the soonest. */
export const skipWait = mutation({
  args: { orderId: v.optional(v.string()) },
  returns: said,
  handler: async (ctx, { orderId }): Promise<Said> => {
    if (!isPlayground()) return OFF;
    let row: Doc<"orders"> | null;
    if (orderId !== undefined) {
      row = await orderOf(ctx, orderId);
      if (!row) return { ok: false, said: "That order isn't there any more." };
      if (!waitOf(row)) return { ok: false, said: `${row.customer}'s order is ${row.state.kind}: it has no wait to skip.` };
    } else {
      const firsts = await Promise.all([
        ctx.db.query("orders").withIndex("by_state_startBy", (q) => q.eq("state.kind", "waiting")).first(),
        ctx.db.query("orders").withIndex("by_state_steepUntil", (q) => q.eq("state.kind", "steeping")).first(),
        ctx.db.query("orders").withIndex("by_state_collectBy", (q) => q.eq("state.kind", "ready")).first(),
      ]);
      row = firsts.filter((each) => each !== null).sort((a, b) => waitOf(a)!.dueAt - waitOf(b)!.dueAt)[0] ?? null;
      if (!row) return { ok: false, said: "No order is waiting on a timer." };
    }
    await ctx.runMutation(internal.playground.dueNow, { orderId: row._id });
    return { ok: true, said: waitOf(row)!.then, orderId: row._id };
  },
});

/** Removes one order, whatever its state. */
export const remove = mutation({
  args: { orderId: v.string() },
  returns: said,
  handler: async (ctx, { orderId }): Promise<Said> => {
    if (!isPlayground()) return OFF;
    const row = await orderOf(ctx, orderId);
    if (!row) return { ok: false, said: "That order isn't there any more." };
    await ctx.runMutation(internal.playground.purge, { ids: [row._id] });
    return { ok: true, said: `Removed ${row.customer}'s order.` };
  },
});

/** Removes the orders in final states: collected, refunded and cold. */
export const clearFinished = mutation({
  args: {},
  returns: said,
  handler: async (ctx): Promise<Said> => {
    if (!isPlayground()) return OFF;
    const ids: Id<"orders">[] = [];
    for (const kind of FINISHED) {
      const rows = await ctx.db.query("orders").withIndex("by_state_startBy", (q) => q.eq("state.kind", kind)).take(MOST - ids.length);
      ids.push(...rows.map((row) => row._id));
    }
    if (!ids.length) return { ok: false, said: "No orders are finished yet, so there's nothing to clear." };
    await ctx.runMutation(internal.playground.purge, { ids });
    return { ok: true, said: `Cleared ${ids.length === 1 ? "1 finished order" : `${ids.length} finished orders`}.` };
  },
});

/** What the hourly refresh does: every order removed, then the seed's. */
export const startAgain = mutation({
  args: {},
  returns: said,
  handler: async (ctx): Promise<Said> => {
    if (!isPlayground()) return OFF;
    await ctx.runMutation(internal.seed.reset, {});
    await ctx.runMutation(internal.seed.seed, {});
    const count = (await ctx.db.query("orders").take(MOST)).length;
    return { ok: true, said: `Started the shop again with ${count} orders.` };
  },
});

// The two steps the buttons can't take from a public mutation: purge needs
// the internal brand, and a deadline brought forward is a raw write.

export const purge = internalMutation({
  args: { ids: v.array(v.id("orders")) },
  returns: v.null(),
  handler: async (ctx, { ids }) => {
    for (const id of ids) if (await ctx.db.get("orders", id)) await order.purge(ctx, id, { force: true });
    return null;
  },
});

// The library has no step that moves a deadline, so this writes the order's
// deadline as now, keeping the rest of its state, and wakes the timers' loop,
// which delivers the timer's event as it would have at the deadline.
export const dueNow = rawInternalMutation({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, { orderId }) => {
    const row = await ctx.db.get("orders", orderId);
    if (!row) return null;
    const now = Date.now();
    const { state } = row;
    const due =
      state.kind === "waiting" ? { ...state, startBy: now } : state.kind === "steeping" ? { ...state, steepUntil: now } : state.kind === "ready" ? { ...state, collectBy: now } : null;
    if (!due) return null;
    // eslint-disable-next-line machines/no-direct-state-writes -- a playground's skipped wait: only the deadline moves, and the loop is woken below
    await ctx.db.patch("orders", orderId, { state: due });
    await ctx.scheduler.runAfter(0, internal.machines.wakeTimerLoop, {});
    return null;
  },
});
