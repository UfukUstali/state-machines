/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { vi } from "vitest";
import { register, listWorkerJobs } from "@convex-dev/state-machines/test";
import { components } from "./_generated/api";
import { machines } from "./machines";
import schema from "./schema";
export { getInternalCtx, runAsInternal } from "@convex-dev/state-machines/test";

// Multiple dots in the file name, so the Convex bundler skips this file.
// Every test instance gets the package's component, with the Batch Worker
// the timers run on.
export const modules = import.meta.glob("./**/*.*s");
/** A test instance with the stateMachines component registered, as convex.config.ts installs it. */
export const withComponent = <T extends Parameters<typeof register>[0]>(t: T) => {
  register(t);
  return t;
};

export const initConvexTest = () => withComponent(convexTest(schema, modules));
export type Test = ReturnType<typeof initConvexTest>;

// Moves fake time on by `ms`, jumping from one due job to the next so a
// three-day wait doesn't take three days of 50 ms steps. Each job runs at its
// own due time, so what it schedules is due from then. The timers' loop is a
// job in the component's Batch Worker, which sleeps until the next deadline, so each timer is
// delivered exactly at its deadline.
export async function advanceTime(t: Test, ms: number) {
  const until = Date.now() + ms;
  for (;;) {
    await settle(t);
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    const due = [...jobs.filter((job) => job.state.kind === "pending").map((job) => job.scheduledTime), ...(await listWorkerJobs(t)).map((job) => job.at)];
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

/** A ConvexError's data, "ok", or another error's message. */
export async function errorDataOf(promise: Promise<unknown>) {
  try {
    await promise;
    return "ok";
  } catch (caught) {
    if (caught instanceof ConvexError) return caught.data;
    return caught instanceof Error ? caught.message : String(caught);
  }
}

/** A ConvexError's code, "ok", or another error's message. */
export async function codeOf(promise: Promise<unknown>) {
  const data = await errorDataOf(promise);
  return typeof data === "object" && data && "code" in data ? (data as { code: string }).code : data;
}

/** A row's history, newest first, as the history component keeps it. Empty for a machine with `history: false`. */
export async function listHistoryOf(t: Test, machine: string, subject: string) {
  const list = await t.run((ctx) => ctx.runQuery(components.stateMachines.lib.list, { machine, subject, order: "desc", paginationOpts: { numItems: 1000, cursor: null } }));
  return list.page;
}

/** A row's pending timers: the deadlines in its state, as `inspect` reports them. None once the row is gone. */
export async function timersOf(t: Test, machine: string, subject: string) {
  const { table, field, states } = machines.manifests.find((manifest) => manifest.name === machine)!;
  return await t.run(async (ctx) => {
    const state = ((await ctx.db.get(table as never, subject as never)) as Record<string, Record<string, unknown>> | null)?.[field];
    const timers = states.find((item) => item.kind === state?.kind)?.timers ?? [];
    return timers.flatMap(({ event, at }) => (at !== undefined ? [{ event, dueAt: state![at] as number }] : []));
  });
}
