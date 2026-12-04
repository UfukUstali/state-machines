/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { componentsGeneric, type GenericDataModel, type GenericQueryCtx } from "convex/server";
import { test } from "vitest";
import type { ComponentApi } from "../component/_generated/component.js";
import { listHistoryOf as readHistory, register } from "../test.js";
import schema from "./fixtures/schema.fixture.js";

// The library's tests run on the fixtures' schema and machines (./fixtures),
// with the component, and its Batch Worker for the timers, registered as an app would have them.
export const modules = import.meta.glob("./**/*.*s");
export const components = componentsGeneric() as unknown as { stateMachines: ComponentApi };

export function initFixtureTest() {
  const t = convexTest(schema, modules);
  register(t);
  return t;
}

/** A row's history, oldest first. */
export const listHistoryOf = (t: { run<R>(fn: (ctx: { runQuery: GenericQueryCtx<GenericDataModel>["runQuery"] }) => Promise<R>): Promise<R> }, machine: string, subject: string) =>
  readHistory(t, components.stateMachines, machine, subject);

export { advanceTime, getInternalCtx, leapTime, runLoopOnce, runAsInternal, listWorkerJobs } from "../test.js";

test("setup", () => {});
