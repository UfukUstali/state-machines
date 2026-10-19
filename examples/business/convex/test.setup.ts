/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import type { GenericId } from "convex/values";
import { vi } from "vitest";
import historySchema from "../../../convex/lib/history/schema";
import { api, components } from "./_generated/api";
import schema from "./schema";
import type { MutationCtx } from "./functions";
import { machines } from "./machines";
import type { InternalCtx } from "../../../convex/lib/machine";

// Multiple dots in the file name, so the Convex bundler skips this file.
// Every test instance gets the history component, whose files are the
// library's, at the repo root.
export const modules = import.meta.glob("./**/*.*s");
const historyModules = import.meta.glob("../../../convex/lib/history/**/*.*s");
export const withHistory = <T extends { registerComponent(path: string, schema: typeof historySchema, glob: typeof historyModules): void }>(t: T) => {
  t.registerComponent("machineHistory", historySchema, historyModules);
  return t;
};

export const initConvexTest = () => withHistory(convexTest(schema, modules));
export type Test = ReturnType<typeof initConvexTest>;

// Moves fake time on by `ms`, letting everything due on the way run. A
// timer's delivery can schedule an action, and the action a mutation that
// arms the next timer, so time moves in steps and each step runs until it
// settles. `step` is the grain: 50 ms for seconds, more for days.
export async function advance(t: Test, ms: number, step = Math.max(50, Math.floor(ms / 400))) {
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

/** A machine's pending timers on a row: its `<field>Timers`, beside its state. None once the row is gone. */
export const timersOf = (t: Test, machine: string, subject: string) =>
  t.run(async (ctx) => {
    const { table, field } = machines.manifests.find((manifest) => manifest.name === machine)!;
    const row = (await ctx.db.get(table as never, subject as never)) as Record<string, unknown> | null;
    return (row?.[`${field}Timers`] ?? []) as { event: string; dueAt: number; job: GenericId<"_scheduled_functions"> }[];
  });
/** A row's history, oldest first, as the machineHistory component keeps it. */
export async function historyOf(t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> }, machine: string, subject: string) {
  const list = await t.run((ctx) => ctx.runQuery(components.machineHistory.lib.list, { machine, subject, paginationOpts: { numItems: 1000, cursor: null } }));
  return list.page;
}

/** Runs through the catalog's internal builder, including its error rethrow. */
export async function throughInternal<Ctx extends object, R>(
  catalog: { internalMutation: unknown },
  ctx: Ctx,
  handler: (ctx: Ctx & InternalCtx) => Promise<R>,
) {
  // Convex exposes _handler at runtime; its published type omits this test hook.
  const fn = (catalog.internalMutation as (fn: object) => { _handler: (ctx: Ctx, args: object) => Promise<R> })({ args: {}, handler });
  return await fn._handler(ctx, {});
}
export const asInternal = <Ctx extends object>(catalog: { internalMutation: unknown }, ctx: Ctx) =>
  throughInternal(catalog, ctx, async (inner) => inner);

/** Exercise the real internal builder, including its error rethrow. */
export const internalRun = <R>(t: Pick<Test, "mutation">, handler: (ctx: MutationCtx & InternalCtx) => Promise<R>) =>
  t.mutation((ctx) => throughInternal(machines, ctx, (inner) => handler(inner as unknown as MutationCtx & InternalCtx)));
