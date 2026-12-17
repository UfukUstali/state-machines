/// <reference types="vite/client" />
import { defineSchema, defineTable, makeFunctionReference, mutationGeneric, type DataModelFromSchemaDefinition } from "convex/server";
import { v, type GenericId } from "convex/values";
import { customCtx, customMutation } from "convex-helpers/server/customFunctions";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { advanceTime, register } from "../test.js";
import { order, power, probe, schema } from "./fixtures/onTransition.fixture.js";
import { defineMachine, defineMachines, type TransitionCtx, type TransitionInfo } from "./machine.js";

const modules = import.meta.glob(["./_generated/*.ts", "./fixtures/onTransition.fixture.ts"]);
const MIA = { subject: "mia" };
const SAM = { subject: "sam" };
type DM = DataModelFromSchemaDefinition<typeof schema>;

const ref = <Args extends Record<string, unknown>, Res>(name: string) =>
  makeFunctionReference<"mutation", Args, Res>(`fixtures/onTransition.fixture:${name}`);
const queryRef = <Args extends Record<string, unknown>, Res>(name: string) =>
  makeFunctionReference<"query", Args, Res>(`fixtures/onTransition.fixture:${name}`);

const closeWithTelemetry = ref<{ id: GenericId<"orders">; reason: string }, unknown>("closeWithTelemetry");
const forceCloseInternal = ref<{ id: GenericId<"orders"> }, unknown>("forceCloseInternal");
const bumpCatchingError = ref<{ id: GenericId<"orders"> }, string>("bumpCatchingError");
const createCatchingError = ref<{ owner: string; dueAt: number }, string>("createCatchingError");
const viewerSend = ref<{ machine: string; id: string; event: unknown }, { status: string }>("viewerSend");
const viewerCreate = ref<{ machine: string; fields: unknown; event: unknown }, { status: string; id?: string }>("viewerCreate");
const retryFailingTimers = ref<{ machine?: string }, number>("retryFailingTimers");
const deliverEvent = ref<{ machine: string; id: string; event: string; dueAt?: number; state?: string }, { status: string }>("deliverEvent");
const listFailingTimers = queryRef<Record<string, never>, { machine: string; subject: string; error: string }[]>("listFailingTimers");
const countOrders = queryRef<Record<string, never>, number>("countOrders");

function initTest() {
  const t = convexTest(schema, modules);
  register(t);
  return t;
}

function recordTransitions() {
  const seen: TransitionInfo[] = [];
  vi.spyOn(probe, "onTransition").mockImplementation(async (_ctx, info) => {
    seen.push(info);
  });
  return seen;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
  probe.emitted.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("onTransition hook", () => {
  test("fires on accepted create, tryCreate, send, and trySend; skips refusals; runs after jobs", async () => {
    const t = initTest();
    const asMia = t.withIdentity(MIA);
    const asSam = t.withIdentity(SAM);
    const dueAt = Date.now() + 60_000;
    const timeline: string[] = [];
    const seen: TransitionInfo[] = [];

    vi.spyOn(probe, "job").mockImplementation(async (note) => {
      timeline.push(`job:${note}`);
    });
    vi.spyOn(probe, "onTransition").mockImplementation(async (_ctx, info) => {
      timeline.push(`transition:${info.machine}:${info.event}:${info.from}->${info.to}`);
      seen.push(info);
    });

    // Refused create & tryCreate (wrong caller): no hook call.
    await expect(asSam.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }))).rejects.toThrow();
    expect(await asSam.run((ctx) => order.tryCreate(ctx, { owner: "mia" }, { type: "CREATE", dueAt }))).toMatchObject({ status: "rejected", code: "NOT_ALLOWED" });
    expect(seen).toEqual([]);

    // Accepted create: job runs before onTransition.
    const { id: id1 } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    expect(timeline).toEqual([`job:create:${id1}`, "transition:order:CREATE:start->open"]);
    expect(seen).toEqual([
      {
        machine: "order",
        table: "orders",
        id: id1,
        event: "CREATE",
        from: "start",
        to: "open",
        by: "owner",
        state: undefined,
        next: { kind: "open", dueAt, count: 0 },
        isFinal: false,
        created: true,
      },
    ]);
    expect(Object.isFrozen(seen[0])).toBe(true);
    expect(Object.isFrozen(seen[0].next)).toBe(true);

    // Accepted tryCreate.
    seen.length = 0;
    const res2 = await asMia.run((ctx) => order.tryCreate(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    expect(res2.status).toBe("done");
    const id2 = (res2 as { status: "done"; id: GenericId<"orders"> }).id;
    expect(seen).toMatchObject([{ machine: "order", id: id2, event: "CREATE", from: "start", to: "open", created: true, isFinal: false }]);

    // Accepted send (stay-put) and trySend (stay-put), then guard refusal on 3rd BUMP.
    seen.length = 0;
    timeline.length = 0;
    await asMia.run((ctx) => order.send(ctx, id1, { type: "BUMP" }));
    expect(timeline).toEqual([`job:step:${id1}:BUMP`, "transition:order:BUMP:open->open"]);
    expect(seen[0]).toEqual({
      machine: "order",
      table: "orders",
      id: id1,
      event: "BUMP",
      from: "open",
      to: "open",
      by: "owner",
      state: { kind: "open", dueAt, count: 0 },
      next: { kind: "open", dueAt, count: 1 },
      isFinal: false,
      created: false,
    });

    const bump2 = await asMia.run((ctx) => order.trySend(ctx, id1, { type: "BUMP" }));
    expect(bump2.status).toBe("done");
    expect(seen).toHaveLength(2);

    // Refused send & trySend (guard blocked & wrong caller): no hook call.
    seen.length = 0;
    await expect(asMia.run((ctx) => order.send(ctx, id1, { type: "BUMP" }))).rejects.toThrow();
    expect(await asMia.run((ctx) => order.trySend(ctx, id1, { type: "BUMP" }))).toMatchObject({ status: "rejected", code: "GUARD_BLOCKED" });
    expect(await asSam.run((ctx) => order.trySend(ctx, id1, { type: "CLOSE", reason: "nope" }))).toMatchObject({ status: "rejected", code: "NOT_ALLOWED" });
    expect(seen).toEqual([]);

    // Transition to final state sets isFinal: true.
    await asMia.run((ctx) => order.send(ctx, id1, { type: "CLOSE", reason: "shipped" }));
    expect(seen).toEqual([
      {
        machine: "order",
        table: "orders",
        id: id1,
        event: "CLOSE",
        from: "open",
        to: "done",
        by: "owner",
        state: { kind: "open", dueAt, count: 2 },
        next: { kind: "done", reason: "shipped" },
        isFinal: true,
        created: false,
      },
    ]);

    // Refused send on final state (NOT_ACCEPTED): no hook call.
    seen.length = 0;
    expect(await asMia.run((ctx) => order.trySend(ctx, id1, { type: "BUMP" }))).toMatchObject({ status: "rejected", code: "NOT_ACCEPTED" });
    expect(seen).toEqual([]);

    // Job throws on send: mutation fails and onTransition does not run.
    vi.spyOn(probe, "job").mockRejectedValueOnce(new Error("send job boom"));
    await expect(asMia.run((ctx) => order.send(ctx, id2, { type: "BUMP" }))).rejects.toThrow("send job boom");
    expect(seen).toEqual([]);
  });

  test("covers multi-machine births on a shared table", async () => {
    const t = initTest();
    const seen = recordTransitions();

    const { id } = await t.run((ctx) => power.create(ctx, { name: "desk" }, { type: "INSTALL" }));
    expect(seen).toEqual([
      {
        machine: "power",
        table: "lamps",
        id,
        event: "INSTALL",
        from: "start",
        to: "off",
        by: "anyone",
        state: undefined,
        next: { kind: "off" },
        isFinal: false,
        created: true,
      },
      {
        machine: "color",
        table: "lamps",
        id,
        event: "INSTALL",
        from: "start",
        to: "white",
        by: "anyone",
        state: undefined,
        next: { kind: "white" },
        isFinal: false,
        created: true,
      },
    ]);
  });

  test("covers creates in effects, and skips both child and parent when the effect throws", async () => {
    const t = initTest();
    const asMia = t.withIdentity(MIA);
    const dueAt = Date.now() + 60_000;
    const { id } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    const seen = recordTransitions();

    // Parent fails after creating child: nothing commits, neither transition fires.
    await expect(asMia.run((ctx) => order.send(ctx, id, { type: "SPAWN", failAfter: true }))).rejects.toThrow("parent failed after create");
    expect(seen).toEqual([]);

    // Parent succeeds: child birth (born into final state) and parent step both fire in order.
    const res = await asMia.run((ctx) => order.send(ctx, id, { type: "SPAWN" }));
    const itemId = res.created.items![0];
    expect(seen).toEqual([
      {
        machine: "item",
        table: "items",
        id: itemId,
        event: "BORN",
        from: "start",
        to: "ready",
        by: `order:${id}`,
        state: undefined,
        next: { kind: "ready" },
        isFinal: true,
        created: true,
      },
      {
        machine: "order",
        table: "orders",
        id,
        event: "SPAWN",
        from: "open",
        to: "open",
        by: "owner",
        state: { kind: "open", dueAt, count: 0 },
        next: { kind: "open", dueAt, count: 1 },
        isFinal: false,
        created: false,
      },
    ]);
  });

  test("covers rollback and ignore links, skips refused ignore receivers and rolled-back chains", async () => {
    const t = initTest();
    const asMia = t.withIdentity(MIA);
    const dueAt = Date.now() + 60_000;
    const { id: a } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    const { id: b } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    const { id: closed } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    await asMia.run((ctx) => order.send(ctx, closed, { type: "CLOSE", reason: "done" }));

    const seen = recordTransitions();

    // Rollback link: both accepted -> fires in step order.
    vi.spyOn(probe, "targets").mockImplementation((id) => (id === a ? [b] : []));
    await asMia.run((ctx) => order.send(ctx, a, { type: "LINK_ROLLBACK" }));
    expect(seen.map((item) => [item.id, item.event, item.by, item.next.count])).toEqual([
      [a, "LINK_ROLLBACK", "owner", 1],
      [b, "FORWARD", `order:${a}`, 1],
    ]);

    // Rollback link: receiver refuses -> entire step rolls back, zero hook calls.
    seen.length = 0;
    vi.spyOn(probe, "targets").mockImplementation((id) => (id === a ? [b, closed] : []));
    await expect(asMia.run((ctx) => order.send(ctx, a, { type: "LINK_ROLLBACK" }))).rejects.toThrow();
    expect(seen).toEqual([]);

    // Ignore link: one receiver accepts, one refuses -> fires for sender + accepted receiver only.
    seen.length = 0;
    vi.spyOn(probe, "targets").mockImplementation((id) => (id === a ? [b, closed] : []));
    await asMia.run((ctx) => order.send(ctx, a, { type: "LINK_IGNORE" }));
    expect(seen.map((item) => [item.id, item.event, item.by, item.next.count])).toEqual([
      [a, "LINK_IGNORE", "owner", 2],
      [b, "FORWARD", `order:${a}`, 2],
    ]);

    // Ignore link whose receiver's own rollback child refuses -> entire ignore branch is undone, only sender fires.
    seen.length = 0;
    const { id: c } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    const { id: d } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    seen.length = 0;
    vi.spyOn(probe, "targets").mockImplementation((id) => (id === c ? [d] : id === d ? [closed] : []));
    await asMia.run((ctx) => order.send(ctx, c, { type: "LINK_IGNORE" }));
    expect(seen.map((item) => [item.id, item.event, item.by])).toEqual([[c, "LINK_IGNORE", "owner"]]);
  });

  test("covers timer deliveries (including ignore links), skips skipped/failing timers, and retries when onTransition throws", async () => {
    const t = initTest();
    const asMia = t.withIdentity(MIA);
    const dueAt = Date.now() + 10_000;
    const { id: a } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    const { id: b } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt: dueAt + 60_000 }));
    const seen = recordTransitions();

    // Skipped timer delivery (not due yet): no hook call.
    expect(await t.mutation(deliverEvent, { machine: "order", id: a, event: "EXPIRE", dueAt, state: "open" })).toMatchObject({ status: "skipped" });
    expect(seen).toEqual([]);

    // Timer that leaves deadline in the past (STILL_DUE): hook does not run.
    vi.spyOn(probe, "stayOpen").mockReturnValueOnce(true);
    await advanceTime(t, 10_000);
    expect(seen).toEqual([]);
    expect(await t.query(listFailingTimers, {})).toHaveLength(1);

    // Timer whose job throws: rolls back and hook does not run.
    vi.spyOn(probe, "job").mockRejectedValueOnce(new Error("job boom"));
    await t.mutation(retryFailingTimers, { machine: "order" });
    await advanceTime(t, 0);
    expect(seen).toEqual([]);
    expect(await t.query(listFailingTimers, {})).toMatchObject([{ error: "job boom" }]);

    // Timer whose onTransition throws: timer rolls back and records failure.
    vi.spyOn(probe, "onTransition").mockRejectedValueOnce(new Error("telemetry boom"));
    await t.mutation(retryFailingTimers, { machine: "order" });
    await advanceTime(t, 0);
    expect(await t.run(async (ctx) => (await ctx.db.get("orders", a))!.state.kind)).toBe("open");
    expect(await t.query(listFailingTimers, {})).toMatchObject([{ error: "telemetry boom" }]);

    // Valid timer retry with an ignore link to b: job runs first, then onTransition runs for both a and b.
    const timeline: string[] = [];
    seen.length = 0;
    vi.spyOn(probe, "targets").mockImplementation((id) => (id === a ? [b] : []));
    vi.spyOn(probe, "job").mockImplementation(async (note) => {
      timeline.push(`job:${note}`);
    });
    vi.spyOn(probe, "onTransition").mockImplementation(async (_ctx, info) => {
      timeline.push(`transition:${info.id}:${info.event}:${info.by}`);
      seen.push(info);
    });
    await t.mutation(retryFailingTimers, { machine: "order" });
    await advanceTime(t, 0);
    expect(await t.query(listFailingTimers, {})).toEqual([]);
    expect(timeline).toEqual([`job:step:${a}:EXPIRE`, `transition:${a}:EXPIRE:timer`, `transition:${b}:FORWARD:order:${a}`]);
    expect(seen).toMatchObject([
      { machine: "order", id: a, event: "EXPIRE", from: "open", to: "done", by: "timer", isFinal: true, created: false },
      { machine: "order", id: b, event: "FORWARD", from: "open", to: "open", by: `order:${a}`, isFinal: false, created: false },
    ]);
  });

  test("covers viewer createRow and sendEvent", async () => {
    const t = initTest();
    const seen = recordTransitions();
    const dueAt = Date.now() + 60_000;

    const made = await t.mutation(viewerCreate, { machine: "order", fields: { owner: "mia" }, event: { type: "CREATE", dueAt } });
    expect(made.status).toBe("done");
    await t.mutation(viewerSend, { machine: "order", id: made.id!, event: { type: "CLOSE", reason: "ops" } });

    expect(seen).toMatchObject([
      { machine: "order", id: made.id, event: "CREATE", from: "start", to: "open", by: "operator as owner", created: true, isFinal: false },
      { machine: "order", id: made.id, event: "CLOSE", from: "open", to: "done", by: "operator as owner", created: false, isFinal: true },
    ]);
  });

  test("passes read-only ctx (db, auth, runQuery) plus outer ctx extras, stripping runMutation, scheduler, and symbols", async () => {
    const t = initTest();
    const asMia = t.withIdentity(MIA);
    const dueAt = Date.now() + 60_000;
    const { id } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));

    const observed: {
      hasInsert: boolean;
      hasPatch: boolean;
      hasReplace: boolean;
      hasDelete: boolean;
      hasRunMutation: boolean;
      hasScheduler: boolean;
      symbolCount: number;
      identity: string | null;
      dbKind: string;
      queriedCount: number;
      traceId: unknown;
    }[] = [];

    vi.spyOn(probe, "onTransition").mockImplementation(async (ctx: TransitionCtx<DM>, info) => {
      const rawCtx = ctx as Record<string, unknown>;
      const rawDb = ctx.db as unknown as Record<string, unknown>;
      const doc = await ctx.db.get("orders", info.id as GenericId<"orders">);
      const total = await ctx.runQuery(countOrders, {});
      const identity = await ctx.auth.getUserIdentity();
      observed.push({
        hasInsert: "insert" in rawDb,
        hasPatch: "patch" in rawDb,
        hasReplace: "replace" in rawDb,
        hasDelete: "delete" in rawDb,
        hasRunMutation: "runMutation" in rawCtx,
        hasScheduler: "scheduler" in rawCtx,
        symbolCount: Object.getOwnPropertySymbols(ctx).length,
        identity: identity?.subject ?? null,
        dbKind: doc!.state.kind,
        queriedCount: total,
        traceId: ctx.traceId,
      });
      const emit = ctx.emit as ((name: string, data: Record<string, unknown>) => void) | undefined;
      if (emit) {
        emit(`${info.machine}.transition`, { from: info.from, event: info.event, to: info.to });
        if (info.isFinal) emit(`${info.machine}.settled`, { outcome: info.to });
      }
    });

    await asMia.mutation(closeWithTelemetry, { id, reason: "fulfilled" });
    expect(observed).toEqual([
      {
        hasInsert: false,
        hasPatch: false,
        hasReplace: false,
        hasDelete: false,
        hasRunMutation: false,
        hasScheduler: false,
        symbolCount: 0,
        identity: "mia",
        dbKind: "done",
        queriedCount: 1,
        traceId: "trace-123",
      },
    ]);
    expect(probe.emitted).toEqual([
      { name: "order.transition", data: { from: "open", event: "CLOSE", to: "done" } },
      { name: "order.settled", data: { outcome: "done" } },
    ]);

    // Internal mutation: internal & guarded symbols are stripped so internal operations cannot be invoked with TransitionCtx.
    observed.length = 0;
    const { id: id2 } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    observed.length = 0;
    await t.mutation(forceCloseInternal, { id: id2 });
    expect(observed).toEqual([
      {
        hasInsert: false,
        hasPatch: false,
        hasReplace: false,
        hasDelete: false,
        hasRunMutation: false,
        hasScheduler: false,
        symbolCount: 0,
        identity: null,
        dbKind: "done",
        queriedCount: 2,
        traceId: undefined,
      },
    ]);

    // Also works when extra ctx properties come from a base builder passed to defineMachines({ mutation }).
    const miniSchema = defineSchema({
      notes: defineTable({ state: v.union(v.object({ kind: v.literal("draft") }), v.object({ kind: v.literal("sent") })) }),
    });
    const note = defineMachine(
      miniSchema,
      {
        name: "note",
        table: "notes",
        history: false,
        callers: { anyone: "" },
        events: { anyone: { MAKE: {}, SEND: {} } },
        states: { start: { on: { MAKE: { to: "draft" } } }, draft: { on: { SEND: { to: "sent" } } }, sent: {} },
      },
      { callers: { anyone: () => true } },
    );
    const seenTags: unknown[] = [];
    const baseMutation = customMutation(mutationGeneric, customCtx(() => ({ requestTag: "from-base" })));
    const mini = defineMachines(miniSchema, [note], {
      mutation: baseMutation as never,
      onTransition: (ctx) => {
        seenTags.push(ctx.requestTag);
      },
    });
    const makeNote = mini.mutation({ args: {}, handler: async (ctx) => await note.create(ctx, {}, { type: "MAKE" }) });
    const miniTest = convexTest(miniSchema, { ...modules, "./mini.ts": async () => ({ makeNote }) });
    await miniTest.mutation(makeFunctionReference<"mutation", Record<string, never>, unknown>("mini:makeNote"), {});
    expect(seenTags).toEqual(["from-base"]);

    // Compile-time checks: TransitionCtx exposes read-only db and forbids runMutation / scheduler.
    const _typeCheck = (ctx: TransitionCtx<DM>, orderId: GenericId<"orders">) => {
      // @ts-expect-error TransitionCtx.db is read-only
      void ctx.db.patch("orders", orderId, { owner: "x" });
      // @ts-expect-error TransitionCtx strips runMutation
      ctx.runMutation?.();
      // @ts-expect-error TransitionCtx strips scheduler
      void ctx.scheduler?.runAfter;
    };
    void _typeCheck;
  });

  test("rolls back the entire mutation when onTransition throws, even if the caller caught the error", async () => {
    const t = initTest();
    const asMia = t.withIdentity(MIA);
    const dueAt = Date.now() + 60_000;

    // On create: throwing in onTransition rolls back the insert even though handler catches it.
    vi.spyOn(probe, "onTransition").mockRejectedValueOnce(new Error("hook create boom"));
    await expect(asMia.mutation(createCatchingError, { owner: "mia", dueAt })).rejects.toThrow("hook create boom");
    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toEqual([]);

    // Create normally, then make onTransition throw on send (both async rejection and synchronous throw).
    const { id } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    vi.spyOn(probe, "onTransition").mockRejectedValueOnce(new Error("hook async boom"));
    await expect(asMia.mutation(bumpCatchingError, { id })).rejects.toThrow("hook async boom");
    expect(await t.run(async (ctx) => (await ctx.db.get("orders", id))!.state)).toEqual({ kind: "open", dueAt, count: 0 });

    vi.spyOn(probe, "onTransition").mockImplementationOnce(() => {
      throw new Error("hook sync boom");
    });
    await expect(asMia.mutation(bumpCatchingError, { id })).rejects.toThrow("hook sync boom");
    expect(await t.run(async (ctx) => (await ctx.db.get("orders", id))!.state)).toEqual({ kind: "open", dueAt, count: 0 });

    // Throwing in onTransition also rolls back committed ignore link sub-transactions.
    const { id: targetId } = await asMia.run((ctx) => order.create(ctx, { owner: "mia" }, { type: "CREATE", dueAt }));
    vi.spyOn(probe, "targets").mockImplementation((senderId) => (senderId === id ? [targetId] : []));
    vi.spyOn(probe, "onTransition").mockRejectedValueOnce(new Error("hook after ignore link boom"));
    await expect(asMia.run((ctx) => order.send(ctx, id, { type: "LINK_IGNORE" }))).rejects.toThrow("hook after ignore link boom");
    expect(await t.run(async (ctx) => (await ctx.db.get("orders", id))!.state)).toEqual({ kind: "open", dueAt, count: 0 });
    expect(await t.run(async (ctx) => (await ctx.db.get("orders", targetId))!.state)).toEqual({ kind: "open", dueAt, count: 0 });
  });
});
