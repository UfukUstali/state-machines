/// <reference types="vite/client" />
import { register, registerTimers } from "@convex-dev/state-machines/test";
import { convexTest } from "convex-test";
import type { GenericDataModel, GenericQueryCtx } from "convex/server";
import { components } from "./_generated/api";
import schema from "./schema";
export { advance, asInternal, throughInternal, workerJobs } from "@convex-dev/state-machines/test";
import { historyOf as readHistory } from "@convex-dev/state-machines/test";

// Multiple dots in the name, so the Convex bundler skips this file, as it
// skips ./fixtures. Every test instance gets the package's component and
// Batch Worker, which the timers run on, as convex.config.ts installs them.
export const modules = import.meta.glob("./**/*.*s");
export const withComponent = <T extends Parameters<typeof register>[0]>(t: T) => {
  register(t);
  registerTimers(t);
  return t;
};
export const initConvexTest = () => withComponent(convexTest(schema, modules));

/** A row's history, oldest first. */
export const historyOf = (t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> }, machine: string, subject: string) =>
  readHistory(t, components.stateMachines, machine, subject);
