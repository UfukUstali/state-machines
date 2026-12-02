/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import { vi } from "vitest";
import { api, components } from "./_generated/api";
import schema from "./schema";
import type { MutationCtx } from "./functions";
import { machines } from "./machines";
import type { InternalCtx } from "@convex-dev/state-machines";
import { register, registerTimers, throughInternal } from "@convex-dev/state-machines/test";
export { asInternal, throughInternal, workerJobs } from "@convex-dev/state-machines/test";

// Multiple dots in the file name, so the Convex bundler skips this file.
// Every test instance gets the package's component and Batch Worker, which
// the timers run on.
export const modules = import.meta.glob("./**/*.*s");
/** A test instance with the stateMachines component and Batch Worker registered, as convex.config.ts installs them. */
export const withComponent = <T extends Parameters<typeof register>[0]>(t: T) => {
  register(t);
  registerTimers(t);
  return t;
};

export const initConvexTest = () => withComponent(convexTest(schema, modules));
export type Test = ReturnType<typeof initConvexTest>;

// Moves fake time on by `ms`, letting everything due on the way run, the
// timers' loop included. A timer's delivery can schedule an action, and the
// action a mutation that sets the next deadline, so time moves in steps and
// each step runs until it settles. `step` is the grain: 50 ms for seconds,
// more for days, when a timer is delivered at the first step past its
// deadline.
export async function advance(t: { finishInProgressScheduledFunctions(): Promise<void> }, ms: number, step = Math.max(50, Math.floor(ms / 400))) {
  const until = Date.now() + ms;
  for (;;) {
    for (let hop = 0; hop < 4; hop++) {
      vi.advanceTimersByTime(0);
      await t.finishInProgressScheduledFunctions();
    }
    if (Date.now() >= until) return;
    vi.advanceTimersByTime(Math.min(step, until - Date.now()));
  }
}

/** A ConvexError's data, or any other error's message. */
export async function errorOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (caught) {
    const data = (caught as { data?: unknown }).data;
    if (data !== undefined) return data as Record<string, unknown>;
    return caught instanceof Error ? caught.message : String(caught);
  }
  return "no error";
}

/** The ID of a row a create made, or an error saying why it wasn't made. */
export async function created<R>(result: Promise<R>) {
  const done = (await result) as { status: string; id?: unknown };
  if (done.status !== "done") throw new Error(`Not created: ${JSON.stringify(done)}`);
  return done.id as R extends { id: infer Id } ? Id : never;
}

/** A mug with 5 in stock, and ana's order for one of them. */
export async function orderSetup() {
  const t = initConvexTest();
  const ana = t.withIdentity({ subject: "ana" });
  const productId = await t.run((ctx) => ctx.db.insert("products", { name: "Mug", price: 12, stock: 5 }));
  const id = await created(ana.mutation(api.order.orders.placeOrder, { lines: [{ productId, quantity: 1 }] }));
  return { t, ana, productId, id };
}

/** A machine's pending timers on a row: the deadlines in its state, as `survey` reports them. None once the row is gone. */
export const timersOf = (t: Test, machine: string, subject: string) =>
  t.run(async (ctx) => {
    const { table, field, states } = machines.manifests.find((manifest) => manifest.name === machine)!;
    const state = ((await ctx.db.get(table as never, subject as never)) as Record<string, Record<string, unknown>> | null)?.[field];
    const timers = states.find((item) => item.kind === state?.kind)?.timers ?? [];
    return timers.flatMap(({ event, at }) => (at !== undefined ? [{ event, dueAt: state![at] as number }] : []));
  });
/** A row's history, oldest first, as the component keeps it. */
export async function historyOf(t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> }, machine: string, subject: string) {
  const list = await t.run((ctx) => ctx.runQuery(components.stateMachines.lib.list, { machine, subject, paginationOpts: { numItems: 1000, cursor: null } }));
  return list.page;
}

/** Exercise the real internal builder, including its error rethrow. */
export const internalRun = <R>(t: Pick<Test, "mutation">, handler: (ctx: MutationCtx & InternalCtx) => Promise<R>) =>
  t.mutation((ctx) => throughInternal(machines, ctx, (inner) => handler(inner as unknown as MutationCtx & InternalCtx)));
