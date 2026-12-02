/// <reference types="vite/client" />
import { register, registerTimers } from "@convex-dev/state-machines/test";
import { convexTest } from "convex-test";
import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import { components } from "./_generated/api";
import schema from "./schema";
export { advance, leap, workerJobs } from "@convex-dev/state-machines/test";
import { historyOf as readHistory } from "@convex-dev/state-machines/test";

// Two dots in the name, so the Convex bundler skips this file. Every test
// gets the package's component and Batch Worker, which the timers run on, as
// convex.config.ts installs them.
export const modules = import.meta.glob("./**/*.*s");
export function initConvexTest() {
  const t = convexTest(schema, modules);
  register(t);
  registerTimers(t);
  return t;
}

/** An order's history, oldest first. */
export const historyOf = (t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> }, subject: string) =>
  readHistory(t, components.stateMachines, "order", subject);
