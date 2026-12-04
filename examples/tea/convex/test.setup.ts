/// <reference types="vite/client" />
import { register } from "@convex-dev/state-machines/test";
import { convexTest } from "convex-test";
import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import { components } from "./_generated/api";
import schema from "./schema";
export { advanceTime, leapTime, listWorkerJobs } from "@convex-dev/state-machines/test";
import { listHistoryOf as readHistory } from "@convex-dev/state-machines/test";

// Two dots in the name, so the Convex bundler skips this file. Every test
// gets the package's component, with the Batch Worker the timers run on, as
// convex.config.ts installs it.
export const modules = import.meta.glob("./**/*.*s");
export function initConvexTest() {
  const t = convexTest(schema, modules);
  register(t);
  return t;
}

/** An order's history, oldest first. */
export const listHistoryOf = (t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> }, subject: string) =>
  readHistory(t, components.stateMachines, "order", subject);
