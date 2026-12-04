import { ConvexError } from "convex/values";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { initConvexTest } from "./test.setup";

// The viewer's functions, as the page calls them: public, and off until the
// deployment's environment turns them on. On the seed's spread of projects.

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function seeded() {
  const t = initConvexTest();
  await t.mutation(internal.seed.spread, {});
  const named = async (name: string) => (await t.run((ctx) => ctx.db.query("projects").collect())).find((row) => row.name === name)!._id;
  return { t, named };
}
const codeOf = (promise: Promise<unknown>) => promise.then(() => "ok", (error: unknown) => (error instanceof ConvexError ? (error.data as { code: string }).code : String(error)));

test("every function answers null until MACHINES_VIEWER is 1, and sending is refused until MACHINES_VIEWER_SEND is too", async () => {
  const { t, named } = await seeded();
  const id = await named("Maths quiz");
  expect(await t.query(api.viewer.getOverview, {})).toBeNull();
  expect(await t.query(api.viewer.countRowsByState, { machine: "project" })).toBeNull();
  expect(await t.query(api.viewer.listRows, { table: "projects" })).toBeNull();
  expect(await t.query(api.viewer.findRow, { table: "projects", id })).toBeNull();
  // Sending alone isn't enough: it needs reading on too.
  vi.stubEnv("MACHINES_VIEWER_SEND", "1");
  expect(await codeOf(t.mutation(api.viewer.sendEvent, { machine: "project", id, event: { type: "BUILD" } }))).toBe("VIEWER_SEND_OFF");
  vi.stubEnv("MACHINES_VIEWER", "1");
  vi.stubEnv("MACHINES_VIEWER_SEND", "");
  expect(await t.query(api.viewer.getOverview, {})).toMatchObject({ send: false, tables: [{ table: "projects", parent: null }, { table: "versions", parent: { table: "projects", field: "projectId" } }] });
  expect(await codeOf(t.mutation(api.viewer.sendEvent, { machine: "project", id, event: { type: "BUILD" } }))).toBe("VIEWER_SEND_OFF");
  expect((await t.run((ctx) => ctx.db.get("projects", id)))!.state.kind).toBe("noApp");
});

test("the seed's spread, counted; and a row's survey is what send would decide: a refused guard, a link from its own version, a live timer", async () => {
  vi.stubEnv("MACHINES_VIEWER", "1");
  vi.stubEnv("MACHINES_VIEWER_SEND", "1");
  const { t, named } = await seeded();
  expect((await t.query(api.viewer.countRowsByState, { machine: "project" }))!.counts).toEqual({ noApp: 3, building: 1, failed: 1, ready: 4, editing: 1, deleted: 2 });
  expect((await t.query(api.viewer.countRowsByState, { machine: "version" }))!.counts).toEqual({ building: 2, ready: 9, failed: 3, timedOut: 0, cancelled: 1 });
  // Noah has 4 credits, so BUILD's guard says no, with its reason. Nobody is signed in: the survey isn't any one caller's.
  const lava = (await t.query(api.viewer.findRow, { table: "projects", id: await named("Lava floor") }))!;
  expect(lava.machines[0].survey!.events).toEqual([
    { event: "BUILD", from: "owner", to: null, allowed: false, code: "GUARD_BLOCKED", reasons: ["A build costs 9 credits, and there aren't enough. Add some credits first."], guards: [{ guard: "canAffordBuild", passed: false }], fields: [] },
    { event: "DELETE", from: "owner", to: "deleted", allowed: true, reasons: [], guards: [], fields: [] },
  ]);
  // A project that's building takes BUILD_SUCCEEDED from the version it's building: the survey tries its versions, and says which.
  const dino = (await t.query(api.viewer.findRow, { table: "projects", id: await named("Dino runner") }))!;
  const building = dino.children[0].rows[0];
  expect(dino.children).toMatchObject([{ table: "versions", field: "projectId", rows: [{ states: { version: { kind: "building", timers: [{ event: "TIMED_OUT" }] } } }] }]);
  expect(dino.machines[0].survey!.events[0]).toEqual({ event: "BUILD_SUCCEEDED", from: "version", to: "ready", allowed: true, reasons: [], guards: [{ guard: "isItsBuild", passed: true }], fields: [], via: building.id });
  // The version itself: the server's events, its project's, and its watchdog with the real due time.
  const version = (await t.query(api.viewer.findRow, { table: "versions", id: building.id }))!;
  expect(version.parent).toMatchObject({ table: "projects", fields: { name: "Dino runner" } });
  expect(version.machines[0].survey).toMatchObject({ kind: "building", state: { kind: "building", model: "primary" }, timers: [{ event: "TIMED_OUT", dueAt: Date.now() + 20_000 }] });
  expect(version.machines[0].survey!.events.map((event) => [event.event, event.from, event.allowed])).toEqual([
    ["SUCCEEDED", "server", true],
    ["FAILED", "server", "needs_input"],
    ["TIMED_OUT", "timer", true],
    ["TRY_FALLBACK", "server", true],
    ["CANCEL", "project", true],
  ]);
  // Try it: the operator sends the server's SUCCEEDED, the link tells the project, and both histories say who.
  expect(await t.mutation(api.viewer.sendEvent, { machine: "version", id: building.id, event: { type: "SUCCEEDED" } })).toMatchObject({ status: "done", from: "building", to: "ready" });
  const after = (await t.query(api.viewer.findRow, { table: "projects", id: dino.summary.id }))!;
  expect(after.summary.states.project.kind).toBe("ready");
  expect(after.machines[0].history[0]).toMatchObject({ event: "BUILD_SUCCEEDED", from: "building", to: "ready", by: `version:${building.id}` });
  expect((await t.query(api.viewer.findRow, { table: "versions", id: building.id }))!.machines[0].history[0]).toMatchObject({ event: "SUCCEEDED", by: "operator as server" });
});
