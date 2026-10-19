/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import type { GenericId } from "convex/values";
import { vi } from "vitest";
import historySchema from "../../../convex/lib/history/schema";
import { components } from "./_generated/api";
import { machines } from "./machines";
import schema from "./schema";
export { asInternal, throughInternal } from "../../../convex/test.setup";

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

// Moves fake time on by `ms`, jumping from one due job to the next so a
// three-day wait doesn't take three days of 50 ms steps. Each job runs at its
// own due time, so what it schedules is due from then.
export async function advance(t: Test, ms: number) {
  const until = Date.now() + ms;
  for (;;) {
    await settle(t);
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const due = jobs.filter((job) => job.state.kind === "pending").map((job) => job.scheduledTime);
    const next = Math.min(...due);
    if (!(next <= until)) break;
    vi.advanceTimersByTime(Math.max(0, next - Date.now()));
  }
  vi.advanceTimersByTime(Math.max(0, until - Date.now()));
  await settle(t);
}

async function settle(t: Test) {
  for (let hop = 0; hop < 6; hop++) {
    vi.advanceTimersByTime(0);
    await t.finishInProgressScheduledFunctions();
  }
}

/** A ConvexError's code, "ok", or another error's message. */
export async function codeOf(promise: Promise<unknown>) {
  try {
    await promise;
    return "ok";
  } catch (caught) {
    if (caught instanceof ConvexError) return (caught.data as { code: string }).code;
    return caught instanceof Error ? caught.message : String(caught);
  }
}

/** A row's history, newest first, as the history component keeps it. Empty for a machine with `history: false`. */
export async function historyOf(t: Test, machine: string, subject: string) {
  const list = await t.run((ctx) => ctx.runQuery(components.machineHistory.lib.list, { machine, subject, order: "desc", paginationOpts: { numItems: 1000, cursor: null } }));
  return list.page;
}

// A machine's timers on its row: `<field>Timers`, beside its state. None once the row is gone.
async function timersOnRow(t: Test, machine: string, subject: string) {
  const { table, field } = machines.manifests.find((manifest) => manifest.name === machine)!;
  return await t.run(async (ctx) => {
    const row = (await ctx.db.get(table as never, subject as never)) as Record<string, unknown> | null;
    return (row?.[`${field}Timers`] ?? []) as { event: string; dueAt: number; job: GenericId<"_scheduled_functions"> }[];
  });
}

/** A row's pending timers. */
export async function timersOf(t: Test, machine: string, subject: string) {
  return (await timersOnRow(t, machine, subject)).map(({ event, dueAt }) => ({ event, dueAt }));
}

/** A timer's scheduled job state: "pending", "failed", "success", "canceled", or "none" with no such timer. */
export async function jobOf(t: Test, machine: string, subject: string, event: string) {
  const timer = (await timersOnRow(t, machine, subject)).find((item) => item.event === event);
  return timer ? await t.run(async (ctx) => (await ctx.db.system.get(timer.job))?.state.kind) : "none";
}
