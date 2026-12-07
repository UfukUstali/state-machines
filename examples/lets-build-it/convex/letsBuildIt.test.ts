import { validate } from "convex-helpers/validators";
import { convexTest } from "convex-test";
import { internalMutationGeneric, internalQueryGeneric, makeFunctionReference, mutationGeneric } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { BUILD_COST, BUILD_TIMEOUT_MS, EDIT_COST } from "./lib/letsBuildIt";
import { defineMachines, deliverEventArgs } from "@convex-dev/state-machines";
import { machines } from "./machines";
import { project } from "./project";
import schema from "./schema";
import { advanceTime, getInternalCtx, listHistoryOf as readHistory, initConvexTest, modules, withComponent, listWorkerJobs } from "./test.setup";
import { version } from "./version";

// Let's Build It on two linked machines, on convex-test: a real scheduler
// and the library's real tables. The lifecycle of a project whose stage
// follows its versions, and the edge cases that could wedge one.

type ProjectEvent = (typeof project)["events"]["owner"]["type"];
type VersionEvent = (typeof version)["events"]["server"]["type"];
type Ctx = Parameters<Parameters<ReturnType<typeof initConvexTest>["run"]>[0]>[0];
const internalCtx = (ctx: Ctx) => getInternalCtx(machines, ctx);
const START = 40;
const MIA = { subject: "mia" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const BUILD = { type: "BUILD" } as const;
const RETRY = { type: "RETRY" } as const;
const PROMOTE = { type: "PROMOTE" } as const;
const DELETE = { type: "DELETE" } as const;
const SUCCEEDED = { type: "SUCCEEDED" } as const;
const FALLBACK = { type: "TRY_FALLBACK" } as const;
const edit = (prompt = "Add lasers") => ({ type: "EDIT", prompt }) as const;
const failed = (error = "The model gave up") => ({ type: "FAILED", error }) as const;

// A ConvexError's data, or any other error's message.
async function errorOf(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (caught) {
    if (caught instanceof ConvexError) return caught.data as Record<string, unknown>;
    return caught instanceof Error ? caught.message : String(caught);
  }
  return "no error";
}

async function setup(startCredits = START, base = initConvexTest()) {
  const accountId = await base.run((ctx) => ctx.db.insert("accounts", { subject: "mia", name: "Mia", credits: startCredits }));
  // Mia, signed in: her identity finds her account.
  const t = base.withIdentity(MIA);
  const { id: projectId } = await t.mutation(api.projects.createProject, { name: "Space cat game" });
  const send = (event: ProjectEvent) => t.mutation(api.projects.send, { projectId, event });
  const sendAll = async (...events: ProjectEvent[]) => {
    for (const event of events) await send(event);
  };
  const row = () => base.run(async (ctx) => (await ctx.db.get("projects", projectId))!);
  const state = async () => (await row()).state;
  const credits = () => base.run(async (ctx) => (await ctx.db.get("accounts", accountId))!.credits);
  const versions = () => base.run((ctx) => ctx.db.query("versions").withIndex("by_project", (q) => q.eq("projectId", projectId)).collect());
  // The version the project is building, the first or an edit.
  const building = async () => {
    const now = await state();
    if (now.kind !== "building" && now.kind !== "editing") throw new Error(`Not building: ${now.kind}`);
    return now.building;
  };
  // A version's watchdog deadline: its building state's timeoutAt, or null once it isn't building.
  const deadlineOf = (versionId: Id<"versions">) =>
    base.run(async (ctx) => {
      const version = await ctx.db.get("versions", versionId);
      return version?.state.kind === "building" ? version.state.timeoutAt : null;
    });
  const failing = () => base.query(internal.machines.listFailingTimers, {});
  // The pipeline reporting on a version (the one building, by default), with a fresh report ID.
  const report = async (event: VersionEvent, versionId?: Id<"versions">, reportId: string = crypto.randomUUID()) =>
    base.mutation(internal.projects.report, { versionId: versionId ?? (await building()), event, reportId });
  const succeed = async () => expect((await report(SUCCEEDED)).status).toBe("done");
  const inspect = () => t.query(api.projects.nextSteps, { projectId });
  const listHistoryOf = (machine: string, subject: string) => readHistory(base, machine, subject);
  const history = () => listHistoryOf("project", projectId);
  return { t, base, accountId, projectId, send, sendAll, row, state, credits, versions, building, deadlineOf, failing, report, succeed, inspect, history, listHistoryOf };
}

describe("the build lifecycle", () => {
  test("a build and an edit spend 9 and 5, each row holds only its state's data, and a step says what it created", async () => {
    const t = await setup();
    expect((await t.row()).state).toEqual({ kind: "noApp" });

    const built = await t.send(BUILD);
    const [v1] = await t.versions();
    expect(built).toEqual({ from: "noApp", to: "building", created: { versions: [v1._id] } });
    expect(await t.state()).toEqual({ kind: "building", building: v1._id });
    // The watchdog's deadline is part of the building state: the library set it on entering.
    expect(v1.state).toEqual({ kind: "building", model: "primary", timeoutAt: Date.now() + BUILD_TIMEOUT_MS });
    expect(await t.credits()).toBe(START - BUILD_COST);

    await t.succeed();
    expect(await t.state()).toEqual({ kind: "ready", current: v1._id });
    expect((await t.versions())[0].state).toEqual({ kind: "ready", model: "primary", builtAt: expect.any(Number) });
    expect(await t.deadlineOf(v1._id)).toBeNull();

    await t.sendAll(edit("Make the cat purple"));
    const v2 = (await t.versions())[1];
    expect(await t.state()).toEqual({ kind: "editing", current: v1._id, building: v2._id });
    await t.succeed();
    expect(await t.state()).toEqual({ kind: "ready", current: v2._id });
    expect(await t.credits()).toBe(START - BUILD_COST - EDIT_COST);
    expect((await t.versions()).map((item) => [item.number, item.request, item.state.kind])).toEqual([
      [1, 'Make "Space cat game"', "ready"],
      [2, "Make the cat purple", "ready"],
    ]);
    // Nothing about the machine is on the row but its state.
    expect(Object.keys(await t.row()).sort()).toEqual(["_creationTime", "_id", "accountId", "name", "nextNumber", "state"]);
  });

  test("a failed build refunds, the project hears which version it was, and RETRY builds a new one", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    expect(await t.report(failed("Out of tokens"))).toEqual({ status: "done", from: "building", to: "failed", created: {} });
    expect((await t.versions())[0].state).toEqual({ kind: "failed", model: "primary", error: "Out of tokens", refunded: BUILD_COST });
    expect(await t.state()).toEqual({ kind: "failed", lastBuild: v1 });
    expect(await t.credits()).toBe(START);

    await t.sendAll(RETRY);
    expect(await t.credits()).toBe(START - BUILD_COST);
    await t.succeed();
    const [, v2] = await t.versions();
    expect(await t.state()).toEqual({ kind: "ready", current: v2._id });
  });

  test("not enough credits: blocked with the guard's reason, nothing spent, and inspect agrees", async () => {
    const t = await setup(BUILD_COST - 1);
    expect(await errorOf(t.send(BUILD))).toMatchObject({ code: "GUARD_BLOCKED", reasons: [expect.stringContaining("A build costs 9 credits")] });
    expect(await t.credits()).toBe(BUILD_COST - 1);
    expect(await t.versions()).toHaveLength(0);
    const build = (await t.inspect())!.events.find((step) => step.event === "BUILD");
    expect(build).toMatchObject({ allowed: false, code: "GUARD_BLOCKED" });
  });

  test("#635: every step inspect offers, send accepts; every one it refuses, send refuses", async () => {
    const t = await setup();
    type Walk = { send?: ProjectEvent; report?: VersionEvent };
    const walk: Walk[] = [{ send: BUILD }, { report: failed() }, { send: RETRY }, { report: SUCCEEDED }, { send: edit() }, { report: SUCCEEDED }];
    for (const next of walk) {
      // EDIT has a payload: the page supplies the one it would send.
      const tried = (await t.t.run((ctx) => project.inspect(ctx, t.projectId, [edit()])))!;
      for (const step of tried.events) {
        const event = (step.event === "EDIT" ? edit() : { type: step.event }) as ProjectEvent;
        // Sent and then thrown away, so the walk isn't disturbed.
        const outcome = await t.t
          .run(async (ctx) => {
            const result = await project.send(ctx, t.projectId, event);
            throw new ConvexError({ thrownAway: result.to });
          })
          .catch((error: ConvexError<{ thrownAway?: string; code?: string }>) =>
            error.data.thrownAway ?? (["NOT_ALLOWED", "NOT_ACCEPTED", "GUARD_BLOCKED"].includes(error.data.code ?? "") ? "rejected" : error.data.code),
          );
        expect(outcome, `${step.event} while ${tried.kind}`).toBe(step.allowed === true ? (step.to ?? tried.kind) : "rejected");
      }
      // Without a prompt to try, EDIT needs one while ready, and isn't possible otherwise.
      const inspection = (await t.inspect())!;
      expect(inspection.events.find((step) => step.event === "EDIT")!.allowed).toBe(inspection.kind === "ready" ? "needs_input" : false);
      if (next.send) await t.sendAll(next.send);
      else expect((await t.report(next.report!)).status).toBe("done");
    }
  });

  test("PROMOTE goes back to the previous working version; with none, the guard says why", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    expect(await errorOf(t.send(PROMOTE))).toMatchObject({ code: "GUARD_BLOCKED", reasons: ["There's no earlier working version to go back to."] });
    await t.sendAll(edit());
    await t.succeed();
    await t.sendAll(PROMOTE);
    const [v1] = await t.versions();
    expect(await t.state()).toEqual({ kind: "ready", current: v1._id });
  });

  test("PROMOTE finds the working version behind 101 failed edits, by an index rather than a capped scan", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    for (let index = 0; index < 101; index++) {
      await t.sendAll(edit(`Edit ${index}`));
      await t.report(failed());
    }
    await t.sendAll(edit("The last one"));
    await t.succeed();
    await t.sendAll(PROMOTE);
    const [v1] = await t.versions();
    expect(await t.state()).toEqual({ kind: "ready", current: v1._id });
  });
});

describe("the watchdog: the version's own deadline, delivered by the timers' loop", () => {
  test("#755: a build that times out is refunded once, its project hears of it, and a late success is refused", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    expect((await t.versions())[0].state).toEqual({ kind: "timedOut", model: "primary", refunded: BUILD_COST });
    expect(await t.state()).toEqual({ kind: "failed", lastBuild: v1 });
    expect(await t.credits()).toBe(START);
    expect(await t.report(SUCCEEDED, v1)).toMatchObject({ status: "rejected", code: "NOT_ACCEPTED", reasons: ["timedOut is final. Nothing more can happen."] });
    expect(await t.credits()).toBe(START);
    // The project's history says who told it.
    expect((await t.history()).at(-1)).toMatchObject({ event: "BUILD_FAILED", from: "building", to: "failed", by: `version:${v1}` });
  });

  test("an edit that times out is refunded, and the app is unchanged", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    await t.sendAll(edit());
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    const [v1, v2] = await t.versions();
    expect(v2.state).toMatchObject({ kind: "timedOut", refunded: EDIT_COST });
    expect(await t.state()).toEqual({ kind: "ready", current: v1._id });
    expect(await t.credits()).toBe(START - BUILD_COST);
  });

  test("TRY_FALLBACK keeps the same deadline and moves to the next model, until none are left", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    const deadline = (await t.deadlineOf(v1))!;
    vi.advanceTimersByTime(5_000);
    expect((await t.report(FALLBACK)).status).toBe("done");
    expect((await t.versions())[0].state).toEqual({ kind: "building", model: "fallback", timeoutAt: deadline });
    expect((await t.report(FALLBACK)).status).toBe("done");
    expect(await t.report(FALLBACK)).toMatchObject({ status: "rejected", code: "GUARD_BLOCKED", reasons: ["There's no other model left to try."] });
    expect((await t.versions())[0].state).toMatchObject({ model: "last-resort" });
    // Still the first deadline: 20 seconds from the start, not from the last fallback.
    await advanceTime(t.base, BUILD_TIMEOUT_MS - 5_000 + 500);
    expect((await t.versions())[0].state.kind).toBe("timedOut");
  });

  test("a build that finishes takes its deadline with it: no refund later, and the loop sleeps", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    await t.succeed();
    expect(await t.deadlineOf(v1)).toBeNull();
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    expect(await t.credits()).toBe(START - BUILD_COST);
    expect((await t.state()).kind).toBe("ready");
    expect(await listWorkerJobs(t.base)).toEqual([]);
  });

  test("a version whose project an operator purged still times out cleanly: nothing to refund, and the project's absence recorded", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    // A refund that assumed the project was there would throw on every retry.
    await t.base.run(async (ctx) => project.purge(await internalCtx(ctx), t.projectId, { force: true }));
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    expect((await t.versions())[0].state).toEqual({ kind: "timedOut", model: "primary", refunded: 0 });
    expect(await t.failing()).toEqual([]);
    expect((await t.listHistoryOf("version", v1)).at(-1)).toMatchObject({ kind: "ignored", reasons: [`project ${t.projectId} refused BUILD_FAILED: No projects row with that ID.`] });
  });
});

describe("bugs from Let's Build It, refused by the machines", () => {
  test("#1162: deleting mid-build refunds, cancels the version and its timeout, and isn't told back", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    expect(await t.send(DELETE)).toEqual({ from: "building", to: "deleted", created: {} });
    expect(await t.state()).toEqual({ kind: "deleted", deletedAt: expect.any(Number) });
    // One link, project to version. CANCEL sends nothing back.
    expect((await t.listHistoryOf("version", v1)).at(-1)).toMatchObject({ kind: "step", event: "CANCEL", from: "building", to: "cancelled", by: `project:${t.projectId}` });
    expect((await t.versions())[0].state).toEqual({ kind: "cancelled", refunded: BUILD_COST });
    expect(await t.credits()).toBe(START);
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    expect(await t.credits()).toBe(START);
    expect(await listWorkerJobs(t.base)).toEqual([]);
  });

  test("#1162: deleting mid-edit refunds the edit, and the working version stays", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    await t.sendAll(edit(), DELETE);
    expect(await t.credits()).toBe(START - BUILD_COST);
    const [v1, v2] = await t.versions();
    expect(v1.state.kind).toBe("ready");
    expect(v2.state).toEqual({ kind: "cancelled", refunded: EDIT_COST });
  });

  test("deleting a working app tells no version, and nothing is refunded", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    expect(await t.send(DELETE)).toEqual({ from: "ready", to: "deleted", created: {} });
    expect(await t.credits()).toBe(START - BUILD_COST);
  });

  test("#1163: no edit before there's an app, and no charge for trying", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    expect(await errorOf(t.send(edit()))).toMatchObject({ code: "NOT_ACCEPTED", reasons: ["EDIT isn't possible while building. It's possible from ready."] });
    await t.report(failed());
    expect(await errorOf(t.send(edit()))).toMatchObject({ code: "NOT_ACCEPTED" });
    expect(await t.credits()).toBe(START);
    expect(await t.versions()).toHaveLength(1);
  });

  test("#884: a second edit while one is building is refused and not charged", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    await t.sendAll(edit());
    expect(await errorOf(t.send(edit("Add a boss level")))).toMatchObject({ code: "NOT_ACCEPTED", reasons: ["EDIT isn't possible while editing. It's possible from ready."] });
    expect(await t.credits()).toBe(START - BUILD_COST - EDIT_COST);
    expect(await t.versions()).toHaveLength(2);
  });

  test("#1164: no switching versions mid-edit, so the edit can't undo it", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    await t.sendAll(edit());
    expect(await errorOf(t.send(PROMOTE))).toMatchObject({ code: "NOT_ACCEPTED", reasons: ["PROMOTE isn't possible while editing. It's possible from ready."] });
    await t.succeed();
    await t.sendAll(PROMOTE);
    const [v1] = await t.versions();
    expect(await t.state()).toEqual({ kind: "ready", current: v1._id });
  });

  test("no fallback model after a timeout", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    expect(await t.report(FALLBACK, v1)).toMatchObject({ status: "rejected", code: "NOT_ACCEPTED", reasons: ["timedOut is final. Nothing more can happen."] });
    expect((await t.versions())[0].state).toEqual({ kind: "timedOut", model: "primary", refunded: BUILD_COST });
  });

  test("a failure after success can't refund", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    await t.succeed();
    expect(await t.report(failed(), v1)).toMatchObject({ status: "rejected", code: "NOT_ACCEPTED" });
    expect(await t.credits()).toBe(START - BUILD_COST);
    expect((await t.versions())[0].state.kind).toBe("ready");
    expect(await t.state()).toEqual({ kind: "ready", current: v1 });
  });

  test("a version the project isn't building can't make itself current: the project refuses in its own sub-transaction, and the version ends anyway", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    // A second building version, which no step of the project made (only a
    // raw write can: app code can't insert versions, or create one by BUILD).
    const stray = await t.base.run((ctx) =>
      ctx.db.insert("versions", { projectId: t.projectId, number: 7, purpose: "edit", request: "stray", cost: 0, state: { kind: "building", model: "primary", timeoutAt: Date.now() + BUILD_TIMEOUT_MS } }),
    );
    // Its ending is its own fact. The project's refusal (isItsBuild, by `from`) is recorded, not undone.
    expect(await t.report(SUCCEEDED, stray)).toEqual({ status: "done", from: "building", to: "ready", created: {} });
    expect(await t.state()).toEqual({ kind: "building", building: v1 });
    expect((await t.listHistoryOf("version", stray)).at(-1)).toMatchObject({
      kind: "ignored",
      event: "SUCCEEDED",
      reasons: [`project ${t.projectId} refused BUILD_SUCCEEDED: That isn't the version this project is building.`],
    });
    await t.succeed();
    expect(await t.state()).toEqual({ kind: "ready", current: v1 });
  });

  test("a timeout refunds even when its project refuses to hear it: the timer can't wedge", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    // The project moved on without its version (a raw write: through the machines it can't).
    await t.base.run((ctx) => ctx.db.patch("projects", t.projectId, { state: { kind: "noApp" } }));
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    expect((await t.versions())[0].state).toEqual({ kind: "timedOut", model: "primary", refunded: BUILD_COST });
    expect(await t.credits()).toBe(START);
    expect(await t.failing()).toEqual([]);
    expect((await t.listHistoryOf("version", v1)).at(-1)).toMatchObject({ kind: "ignored", event: "TIMED_OUT", by: "timer" });
  });

  test("purge can't wedge a project: it refuses a building version, and forced, the project's DELETE ignores it's gone", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    const purge = (force: boolean) => t.base.run(async (ctx) => version.purge(await internalCtx(ctx), v1, { force }));
    expect(await errorOf(purge(false))).toMatchObject({ code: "NOT_FINAL" });
    // An operator forces it: no refund, as nothing ended the build.
    await purge(true);
    expect(await t.versions()).toEqual([]);
    expect((await t.listHistoryOf("version", v1)).at(-1)).toMatchObject({ kind: "purged", from: "building", by: "server", reasons: ["forced"] });
    // A rollback link would roll the DELETE back forever: CANCEL's receiver is gone.
    expect((await t.inspect())!.events.find((step) => step.event === "DELETE")).toMatchObject({ allowed: true });
    expect(await t.send(DELETE)).toMatchObject({ from: "building", to: "deleted" });
    expect((await t.history()).at(-1)).toMatchObject({ kind: "ignored", event: "DELETE", reasons: [`version ${v1} refused CANCEL: No versions row with that ID.`] });
    // Its deadline went with the row: past it, nothing is refunded and nothing fails.
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    expect(await t.credits()).toBe(START - BUILD_COST);
    expect(await t.failing()).toEqual([]);
  });

  test("#753: a step that fails halfway rolls back whole: no refund, no state, no timer change, no link", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    const before = { row: await t.row(), versions: await t.versions(), credits: await t.credits() };
    const reportFailing = makeFunctionReference<"mutation", { versionId: Id<"versions">; event: VersionEvent; table: string; nth: number }>(
      "fixtures/writes.fixture:reportFailing",
    );
    // The refund is written, then the version's own write (its state and timers) fails.
    const failed: VersionEvent = { type: "FAILED", error: "The model gave up" };
    expect(await errorOf(t.base.mutation(reportFailing, { versionId: v1, event: failed, table: "versions", nth: 1 }))).toContain("The versions write failed.");
    expect(await t.credits()).toBe(before.credits);
    expect(await t.row()).toEqual(before.row);
    expect(await t.versions()).toEqual(before.versions);
    await t.succeed();
    expect((await t.state()).kind).toBe("ready");
  });

  test("#753: a step that fails after it created a version leaves no version, no charge and no timer", async () => {
    const t = await setup();
    const sendFailing = makeFunctionReference<"mutation", { projectId: Id<"projects">; event: ProjectEvent; table: string; nth: number }>("fixtures/writes.fixture:sendFailing");
    // The charge (projects' first write) and the version are written, then the project's state fails (its second).
    expect(await errorOf(t.t.mutation(sendFailing, { projectId: t.projectId, event: BUILD, table: "projects", nth: 2 }))).toContain("The projects write failed.");
    expect(await t.versions()).toEqual([]);
    expect(await t.credits()).toBe(START);
    expect(await t.row()).toMatchObject({ state: { kind: "noApp" }, nextNumber: 1 });
    expect(await t.base.run((ctx) => ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
  });
});

describe("who may send what", () => {
  test("another kid can't touch Mia's project: refused with the role's reason before any guard, and inspect tells them nothing", async () => {
    const t = await setup();
    await t.base.run((ctx) => ctx.db.insert("accounts", { subject: "sam", name: "Sam", credits: 100 }));
    const asSam = t.base.withIdentity({ subject: "sam" });
    expect(await errorOf(asSam.mutation(api.projects.send, { projectId: t.projectId, event: BUILD }))).toMatchObject({
      code: "NOT_ALLOWED",
      reasons: ["Only the kid who owns this project can do that."],
    });
    expect(await t.credits()).toBe(START);
    expect(await asSam.query(api.projects.nextSteps, { projectId: t.projectId })).toBeNull();
    // A project is made in the caller's own account, which a caller needs, never one the client names.
    expect(await errorOf(t.base.withIdentity({ subject: "kim" }).mutation(api.projects.createProject, { name: "Sneaky" }))).toMatchObject({ code: "NOT_SIGNED_IN" });
    expect(await asSam.mutation(api.projects.createProject, { name: "Sam's own" })).toMatchObject({ from: "start", to: "noApp" });
    // Mia sees her events. CREATE only makes a project, so an existing one doesn't list it.
    expect((await t.inspect())!.events.map((step) => [step.event, step.allowed])).toEqual([
      ["BUILD", true],
      ["EDIT", false],
      ["RETRY", false],
      ["PROMOTE", false],
      ["DELETE", true],
    ]);
  });

  test("reads check ownership: another kid reads nothing, and history is the project's facts, not the library's rows", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    await t.base.run((ctx) => ctx.db.insert("accounts", { subject: "sam", name: "Sam", credits: 0 }));
    const asSam = t.base.withIdentity({ subject: "sam" });
    const page = { paginationOpts: { numItems: 10, cursor: null } };
    expect(await asSam.query(api.projects.get, { projectId: t.projectId })).toBeNull();
    expect(await asSam.query(api.projects.nextSteps, { projectId: t.projectId })).toBeNull();
    expect((await asSam.query(api.projects.history, { projectId: t.projectId, ...page })).page).toEqual([]);
    // Mia reads all of it.
    expect((await t.t.query(api.projects.get, { projectId: t.projectId }))!.versions).toHaveLength(1);
    expect((await t.t.query(api.projects.history, { projectId: t.projectId, ...page })).page).toEqual([
      { kind: "step", event: "BUILD", from: "noApp", to: "building", by: "owner", reasons: [], at: expect.any(Number) },
      { kind: "step", event: "CREATE", from: "start", to: "noApp", by: "owner", reasons: [], at: expect.any(Number) },
    ]);
    void v1;
  });

  test("callers can't send what only a machine, a timer or the server can", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    const attempt = (machine: typeof project | typeof version, id: string, type: string) =>
      errorOf(t.t.run((ctx) => (machine.send as (...args: unknown[]) => Promise<unknown>)(ctx, id, { type })));
    expect(await attempt(project, t.projectId, "BUILD_SUCCEEDED")).toMatchObject({ code: "INVALID_EVENT" });
    expect(await attempt(version, v1, "CANCEL")).toMatchObject({ code: "INVALID_EVENT" });
    expect(await attempt(version, v1, "TIMED_OUT")).toMatchObject({ code: "INVALID_EVENT" });
    // The pipeline's reports are server events: only an internalMutation's ctx sends them.
    expect(await attempt(version, v1, "SUCCEEDED")).toMatchObject({
      code: "INTERNAL_ONLY",
      message: "SUCCEEDED is a server event: send it from a function built with the app's internalMutation.",
    });
    expect((await t.state()).kind).toBe("building");
  });

  test("a malformed ID, another table's ID and a malformed payload are refused cleanly, and say nothing about other rows", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    const sendAs = (id: string, event: object) => errorOf(t.t.run((ctx) => project.send(ctx, id as Id<"projects">, event as ProjectEvent)));
    expect(await sendAs("nonsense", BUILD)).toMatchObject({ code: "NOT_FOUND" });
    expect(await sendAs(v1, BUILD)).toEqual({ code: "NOT_FOUND", message: "No projects row with that ID." });
    expect(await sendAs(t.projectId, { type: "EDIT" })).toMatchObject({ code: "INVALID_EVENT" });
    expect(await sendAs(t.projectId, { type: "EDIT", prompt: 5 })).toMatchObject({ code: "INVALID_EVENT" });
    expect(await sendAs(t.projectId, { type: "DELETE", extra: true })).toMatchObject({ code: "INVALID_EVENT" });
    expect((await t.state()).kind).toBe("building");
    // And inspect checks what it's given as send does: EDIT with a numeric prompt isn't allowed.
    expect(await errorOf(t.t.run((ctx) => project.inspect(ctx, t.projectId, [{ type: "EDIT", prompt: 123 } as never])))).toMatchObject({ code: "INVALID_EVENT" });
  });

  test("two sends on one ctx at once: the second throws CONCURRENT_SEND, instead of losing the first one's update", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    await t.succeed();
    // Run naively, each would read the project before either wrote it, so both
    // would charge for an edit and the second would overwrite the first's version.
    const settled = await t.t.run(async (ctx) =>
      (await Promise.allSettled([project.send(ctx, t.projectId, edit("one")), project.send(ctx, t.projectId, edit("two"))])).map((item) =>
        item.status === "fulfilled" ? item.value.to : (item.reason as ConvexError<{ code: string }>).data.code,
      ),
    );
    expect(settled).toEqual(["editing", "CONCURRENT_SEND"]);
    expect(await t.versions()).toHaveLength(2);
    expect(await t.credits()).toBe(START - BUILD_COST - EDIT_COST);
    // In turn, the second is refused by the state the first left.
    await t.succeed();
    const results = await t.t.run(async (ctx) => [
      (await project.send(ctx, t.projectId, edit("one"))).to,
      await project.send(ctx, t.projectId, edit("two")).catch((error: ConvexError<{ code: string }>) => error.data.code),
    ]);
    expect(results).toEqual(["editing", "NOT_ACCEPTED"]);
  });
});

describe("transactions, links and the boundary", () => {
  test("the declared links line up across the two machines, and the catalog says everything that's wrong at once", () => {
    expect(machines.manifests.map((machine) => machine.name)).toEqual(["project", "version"]);
    let problems = "";
    try {
      defineMachines(schema, [project], { mutation: mutationGeneric, internalMutation: internalMutationGeneric, internalQuery: internalQueryGeneric });
    } catch (error) {
      problems = (error as Error).message;
    }
    expect(problems.split("\n")).toEqual(
      expect.arrayContaining([
        `- project noApp on BUILD creates "version", which isn't defined.`,
        `- project building on DELETE sends to "version", which isn't defined.`,
        `- project takes BUILD_SUCCEEDED from "version", which isn't a role or a defined machine.`,
        "- versions.state holds a state union, but no machine in the catalog is on it.",
        "- project is already in a catalog: an app has one, in convex/machines.ts.",
      ]),
    );
  });

  test("a retried pipeline report runs once, by its version and its ID; a refused one isn't kept, so its retry runs", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    expect((await t.report(FALLBACK, v1, "report-1")).status).toBe("done");
    expect(await t.report(FALLBACK, v1, "report-1")).toEqual({ status: "duplicate" });
    // Without the boundary, a second TRY_FALLBACK would have skipped a model.
    expect((await t.versions())[0].state).toMatchObject({ kind: "building", model: "fallback" });
    // The ID is kept per version, and only once the step is done: a refused
    // report doesn't use it up, and another version's report with that ID runs.
    expect((await t.report(FALLBACK, v1, "report-2")).status).toBe("done");
    expect((await t.report(FALLBACK, v1, "report-3")).status).toBe("rejected");
    await t.succeed();
    await t.sendAll(edit());
    const v2 = await t.building();
    expect((await t.report(FALLBACK, v2, "report-1")).status).toBe("done");
    expect((await t.report(failed(), v1, "report-3")).status).toBe("rejected");
    expect(await t.report(failed(), v2, "report-3")).toMatchObject({ status: "done", to: "failed" });
  });

  // Every delivery to a project throws while `bug.on`: its step failing in its sub-transaction, after a bad deploy.
  function withProjectBug() {
    const bug = { on: true };
    const brokenDeliver = machines.internalMutation({
      args: deliverEventArgs,
      handler: async (ctx, args) => {
        if (bug.on && args.machine === "project") throw new Error("The project's step broke.");
        return await machines.deliverEvent(ctx, args);
      },
    });
    const real = modules["./machines.ts"];
    return { bug, base: withComponent(convexTest(schema, { ...modules, "./machines.ts": async () => ({ ...((await real()) as object), deliverEvent: brokenDeliver }) })) };
  }

  test("a bug in the project's step fails the pipeline's report, which isn't kept, so the retry runs once it's fixed", async () => {
    const { bug, base } = withProjectBug();
    const t = await setup(START, base);
    await t.sendAll(BUILD);
    const v1 = await t.building();
    // Ignored, the version would be ready, the report kept, and the project building forever.
    expect(await errorOf(t.report(SUCCEEDED, v1, "r1"))).toContain("The project's step broke.");
    expect((await t.versions())[0].state).toMatchObject({ kind: "building", timeoutAt: Date.now() + BUILD_TIMEOUT_MS });
    expect(await t.base.run((ctx) => ctx.db.query("reports").collect())).toEqual([]);
    bug.on = false;
    expect(await t.report(SUCCEEDED, v1, "r1")).toMatchObject({ status: "done", to: "ready" });
    expect(await t.state()).toEqual({ kind: "ready", current: v1 });
  });

  test("a timeout whose project has a bug is recorded and retried, and the cron's check names it until retryFailingTimers delivers it", async () => {
    const { bug, base } = withProjectBug();
    const t = await setup(START, base);
    await t.sendAll(BUILD);
    const v1 = await t.building();
    const timeoutAt = (await t.deadlineOf(v1))!;
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 1_000);
    // The link to the project threw, so the whole timeout rolled back: no refund yet, and the failure is recorded for a retry.
    expect((await t.versions())[0].state).toMatchObject({ kind: "building", timeoutAt });
    expect(await t.credits()).toBe(START - BUILD_COST);
    expect(await t.failing()).toEqual([
      { machine: "version", subject: v1, state: "building", event: "TIMED_OUT", dueAt: timeoutAt, error: expect.stringContaining("The project's step broke."), attempts: 1, retryAt: timeoutAt + 60_000 },
    ]);
    expect(await errorOf(t.base.mutation(internal.machines.checkTimers, {}))).toContain(`version TIMED_OUT on ${v1}`);
    bug.on = false;
    expect(await t.base.mutation(internal.machines.retryFailingTimers, { machine: "version" })).toBe(1);
    await advanceTime(t.base, 100);
    expect((await t.versions())[0].state).toEqual({ kind: "timedOut", model: "primary", refunded: BUILD_COST });
    expect(await t.state()).toEqual({ kind: "failed", lastBuild: v1 });
    expect(await t.credits()).toBe(START);
    expect(await t.failing()).toEqual([]);
    expect(await t.base.mutation(internal.machines.checkTimers, {})).toBeNull();
  });

  test("left alone, a failing timeout heals at its own retry a minute later, once the bug is fixed", async () => {
    const { bug, base } = withProjectBug();
    const t = await setup(START, base);
    await t.sendAll(BUILD);
    const v1 = await t.building();
    await advanceTime(t.base, BUILD_TIMEOUT_MS + 100);
    expect(await t.failing()).toMatchObject([{ subject: v1, attempts: 1 }]);
    bug.on = false;
    await advanceTime(t.base, 60_000);
    expect((await t.versions())[0].state).toEqual({ kind: "timedOut", model: "primary", refunded: BUILD_COST });
    expect(await t.credits()).toBe(START);
    expect(await t.failing()).toEqual([]);
  });

  test("the results' validators are this machine's: `created` has only the tables it creates, and inspect's events are its own", () => {
    const done = { from: "noApp", to: "building" } as const;
    expect(validate(project.results.send, { ...done, created: { versions: [] } })).toBe(true);
    expect(validate(project.results.send, { ...done, created: { projects: [] } })).toBe(false);
    expect(validate(project.results.trySend, { status: "done", ...done, created: { versions: [] } })).toBe(true);
    expect(validate(project.results.trySend, { status: "rejected", code: "NOT_ACCEPTED", reasons: [] })).toBe(true);
    const step = { event: "BUILD", to: null, allowed: false, reasons: [] };
    expect(validate(project.results.inspect, { kind: "ready", events: [step], timers: [] })).toBe(true);
    expect(validate(project.results.inspect, { kind: "ready", events: [{ ...step, event: "SUCCEEDED" }], timers: [] })).toBe(false);
    // A version has no roles, so no caller's inspect is anything but null.
    expect(validate(version.results.inspect, null)).toBe(true);
    expect(validate(version.results.send, { from: "building", to: "ready", created: {} })).toBe(true);
    expect(validate(version.results.trySend, { status: "done", from: "building", to: "ready", created: {} })).toBe(true);
  });

  test("history keeps every step, the ones its versions sent too, and who sent each", async () => {
    const t = await setup();
    await t.sendAll(BUILD);
    const v1 = await t.building();
    await t.succeed();
    await t.sendAll(edit("Add lasers"));
    expect((await t.history()).map(({ kind, event, from, to, by }) => [kind, event, from, to, by])).toEqual([
      ["step", "CREATE", "start", "noApp", "owner"],
      ["step", "BUILD", "noApp", "building", "owner"],
      ["step", "BUILD_SUCCEEDED", "building", "ready", `version:${v1}`],
      ["step", "EDIT", "ready", "editing", "owner"],
    ]);
  });

  test("the seed imports Mia's projects by the server's start event, history says the server did, and reset clears it all", async () => {
    const t = initConvexTest();
    const seeded = (await t.mutation(internal.seed.seed, {}))!;
    const quiz = seeded.projects["Maths quiz"];
    expect(await t.run(async (ctx) => (await ctx.db.get("projects", quiz))!.state)).toEqual({ kind: "noApp" });
    expect(await readHistory(t, "project", quiz)).toMatchObject([{ kind: "step", event: "IMPORT", from: "start", to: "noApp", by: "server" }]);
    // Building it is Mia's to do, with her identity.
    expect(await t.withIdentity(MIA).mutation(api.projects.send, { projectId: quiz, event: BUILD })).toMatchObject({ from: "noApp", to: "building" });
    expect(await t.mutation(internal.seed.seed, {})).toBeNull();
    // Reset purges every row through its machines, so the build's deadline goes with it.
    await t.mutation(internal.seed.reset, {});
    expect(await t.run(async (ctx) => [await ctx.db.query("projects").collect(), await ctx.db.query("versions").collect()])).toEqual([[], []]);
    await advanceTime(t, BUILD_TIMEOUT_MS + 1_000);
    expect(await t.query(internal.machines.listFailingTimers, {})).toEqual([]);
    expect(await listWorkerJobs(t)).toEqual([]);
  });

  test("the endpoints around the machines: credits only go up, and a missing project reads as nothing", async () => {
    const t = await setup();
    await t.base.mutation(internal.projects.addCredits, { accountId: t.accountId, credits: 5 });
    expect(await t.credits()).toBe(START + 5);
    for (const credits of [0, -5, NaN, Infinity]) expect(await errorOf(t.base.mutation(internal.projects.addCredits, { accountId: t.accountId, credits }))).toMatchObject({ code: "INVALID_CREDITS" });
    // Nor a top-up that makes the balance infinite: no build could spend it down.
    await t.base.mutation(internal.projects.addCredits, { accountId: t.accountId, credits: Number.MAX_VALUE });
    expect(await errorOf(t.base.mutation(internal.projects.addCredits, { accountId: t.accountId, credits: Number.MAX_VALUE }))).toMatchObject({ code: "INVALID_CREDITS" });
    expect(await t.credits()).toBe(Number.MAX_VALUE);
    const gone = await t.base.run(async (ctx) => {
      const id = await ctx.db.insert("accounts", { subject: "gone", name: "Gone", credits: 0 });
      await ctx.db.delete("accounts", id);
      return id;
    });
    expect(await errorOf(t.base.mutation(internal.projects.addCredits, { accountId: gone, credits: 5 }))).toMatchObject({ code: "NOT_FOUND" });
    await t.base.run(async (ctx) => project.purge(await internalCtx(ctx), t.projectId, { force: true }));
    expect(await t.t.query(api.projects.get, { projectId: t.projectId })).toBeNull();
    expect(await t.inspect()).toBeNull();
  });
});
