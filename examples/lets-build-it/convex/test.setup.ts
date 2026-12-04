/// <reference types="vite/client" />
import { register } from "@convex-dev/state-machines/test";
import { convexTest } from "convex-test";
import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import { components } from "./_generated/api";
import schema from "./schema";
export { advanceTime, getInternalCtx, runAsInternal, listWorkerJobs } from "@convex-dev/state-machines/test";
import { listHistoryOf as readHistory } from "@convex-dev/state-machines/test";

// Multiple dots in the name, so the Convex bundler skips this file, as it
// skips ./fixtures. Every test instance gets the package's component, with
// the Batch Worker the timers run on, as convex.config.ts installs it.
export const modules = import.meta.glob("./**/*.*s");
export const withComponent = <T extends Parameters<typeof register>[0]>(t: T) => {
  register(t);
  return t;
};
export const initConvexTest = () => withComponent(convexTest(schema, modules));

/** A row's history, oldest first. */
export const listHistoryOf = (t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> }, machine: string, subject: string) =>
  readHistory(t, components.stateMachines, machine, subject);
