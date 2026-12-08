/// <reference types="vite/client" />
// Helpers for testing an app's machines with convex-test and vitest:
// `import { register } from "@convex-dev/state-machines/test"`.
import batchWorker from "@convex-dev/batch-worker/test";
import type { TestConvex } from "convex-test";
import { componentsGeneric, type GenericDataModel, type GenericQueryCtx, type GenericSchema, type SchemaDefinition } from "convex/server";
import { vi } from "vitest";
import type { ComponentApi } from "./component/_generated/component.js";
import schema from "./component/schema.js";
const modules = import.meta.glob("./component/**/*.ts");

/**
 * Registers the component with a convex-test instance, under the name it has
 * in the app's convex.config.ts, and returns its API. Its Batch Worker, which
 * the timers' loop runs on, comes with it, as `${name}/batchWorker`.
 */
export function register<Schema extends SchemaDefinition<GenericSchema, boolean>>(t: TestConvex<Schema>, name: string = "stateMachines") {
  t.registerComponent(name, schema, modules);
  batchWorker.register(t, `${name}/batchWorker`);
  return componentsGeneric()[name] as unknown as ComponentApi;
}

/** A row's history, oldest first, as the component keeps it. */
export async function listHistoryOf(
  t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> },
  component: ComponentApi,
  machine: string,
  subject: string,
) {
  const page = (cursor: string | null) => t.run((ctx) => ctx.runQuery(component.lib.list, { machine, subject, paginationOpts: { numItems: 1000, cursor } }));
  let list = await page(null);
  const entries = [...list.page];
  while (!list.isDone) {
    list = await page(list.continueCursor);
    entries.push(...list.page);
  }
  return entries;
}

// The ctx the catalog's internal functions take: the internal brand, typed by the catalog itself.
type InternalOf<Catalog> = Catalog extends { deliverEvent: (ctx: infer Ctx, ...args: never[]) => unknown } ? Ctx : never;
type Catalog = { internalMutation: unknown; deliverEvent: unknown };

/**
 * Runs `handler` as Convex runs the body of a function built with the
 * catalog's internalMutation: the guarded db, the internal brand, and the
 * builder's check when it returns. The catalog keeps the brand inside its
 * builders, so this is a test's way in: the builder's own handler, which a
 * registered function keeps as `_handler` (convex-test calls it so too).
 */
export async function runAsInternal<C extends Catalog, Ctx extends object, R>(catalog: C, ctx: Ctx, handler: (ctx: Ctx & InternalOf<C>) => Promise<R>) {
  const fn = (catalog.internalMutation as (fn: object) => { _handler: (ctx: Ctx, args: object) => Promise<R> })({ args: {}, handler });
  return await fn._handler(ctx, {});
}

/**
 * A test's ctx as the app's internalMutation gives it to a handler: how a test
 * sends `server` events and purges. The builder's check has already run when
 * this returns, so a send that fails half done and is caught still commits
 * its writes. Use runAsInternal around the send to test that rollback.
 */
export const getInternalCtx = <C extends Catalog, Ctx extends object>(catalog: C, ctx: Ctx) => runAsInternal(catalog, ctx, async (inner) => inner);

/**
 * Moves fake time on by `ms` (with `vi.useFakeTimers()`), running every
 * scheduled function due on the way, the timers' loop included, at its due
 * time, and whatever those schedule that is also due.
 */
export async function advanceTime(t: { finishInProgressScheduledFunctions(): Promise<void> }, ms: number) {
  const until = Date.now() + Math.ceil(ms); // fake timers count whole milliseconds
  let now = Date.now();
  let ranNow = 0;
  for (;;) {
    await t.finishInProgressScheduledFunctions();
    // A timer of our own at `until`. advanceTimersToNextTimer fires every timer
    // due at the earliest time, so we're done when ours was the only one to fire.
    let reached = false;
    const end = setTimeout(() => (reached = true), Math.min(Math.max(0, until - Date.now()), MAX_DELAY_MS));
    const waiting = vi.getTimerCount();
    vi.advanceTimersToNextTimer();
    const fired = waiting - vi.getTimerCount();
    clearTimeout(end);
    if (reached && fired === 1 && Date.now() >= until) return;
    ranNow = Date.now() === now ? ranNow + 1 : 0;
    now = Date.now();
    if (ranNow > MAX_AT_ONE_TIME) throw new Error(`advanceTime: over ${MAX_AT_ONE_TIME} timers fired at one instant. Do scheduled functions keep scheduling each other with no delay?`);
  }
}
// setTimeout's longest delay, about 24.8 days: a longer one fires at once.
const MAX_DELAY_MS = 2 ** 31 - 1;
const MAX_AT_ONE_TIME = 10_000;

/**
 * Moves fake time on by `ms` in one leap, then runs what fell due until it
 * settles: for a wait in which the timers' loop runs at most once, which
 * `advanceTime` would step through 50 ms at a time.
 */
export async function leapTime(t: { finishInProgressScheduledFunctions(): Promise<void> }, ms: number) {
  vi.advanceTimersByTime(ms);
  await advanceTime(t, 0);
}

/** One run of the timers' loop, at the current instant: the run a ping or a sleep scheduled, and nothing it schedules after it. */
export async function runLoopOnce(t: { finishInProgressScheduledFunctions(): Promise<void> }) {
  vi.advanceTimersByTime(0);
  await t.finishInProgressScheduledFunctions();
}

type ScheduledReader = { db: { system: { query(table: "_scheduled_functions"): { collect(): Promise<{ name: string; state: { kind: string }; scheduledTime: number }[]> } } } };
/**
 * The timers' loop's pending runs in the component's Batch Worker
 * (`loop:loop`, and its `monitor:monitor`), with when each is due: empty
 * while the loop is fully asleep, with no deadline anywhere. `name` is the
 * component's, as `register` took it.
 */
export async function listWorkerJobs(t: object, name: string = "stateMachines") {
  const app = t as { runInComponent<R>(path: string, fn: (ctx: ScheduledReader) => Promise<R>): Promise<R> };
  const jobs = await app.runInComponent(`${name}/batchWorker`, async (ctx) => await ctx.db.system.query("_scheduled_functions").collect());
  return jobs.filter((job) => job.state.kind === "pending").map((job) => ({ name: job.name, at: job.scheduledTime }));
}

export default { register, schema, modules };
