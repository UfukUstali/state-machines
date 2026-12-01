/// <reference types="vite/client" />
import batchWorker from "@convex-dev/batch-worker/test";
import { componentsGeneric, defineSchema, defineTable, internalMutationGeneric, internalQueryGeneric, makeFunctionReference, mutationGeneric } from "convex/server";
import { v, type GenericId } from "convex/values";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { ComponentApi } from "../../component/_generated/component.js";
import { advance, historyOf, register } from "../../test.js";
import { defineMachine, defineMachines, machineTimers, timerLimits, TIMER_WORKER } from "../machine.js";
import { modules } from "../setup.test.js";
import { grinder, CHECK_EVERY_MS, COUNT_EVERY_MS, machines, till } from "./machines.fixture.js";
import { BREW_MS, COLLECT_WITHIN_MS, order, START_WITHIN_MS } from "./order.fixture.js";
import schema from "./schema.fixture.js";

// Deadline timers, on a coffee shop (./order.fixture.ts, ./machines.fixture.ts):
// each timer is a field in its state, and one Batch Worker loop delivers the
// rows whose deadline has passed.

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const components = componentsGeneric() as unknown as { stateMachines: ComponentApi };
function initCoffeeTest() {
  const t = convexTest(schema, modules);
  register(t);
  batchWorker.register(t, "batchWorker");
  return t;
}
type T = ReturnType<typeof initCoffeeTest>;
type Ctx = Parameters<Parameters<T["run"]>[0]>[0];
type Failure = { machine: string; subject: string; event: string; dueAt: number; error: string; attempts: number; retryAt: number };
const failing = (t: T) => t.query(makeFunctionReference<"query", Record<string, never>, Failure[]>("coffee/machines.fixture:failingTimers"), {});
const retryTimers = makeFunctionReference<"mutation", { machine?: string; event?: string }, number>("coffee/machines.fixture:retryTimers");

async function created<Id>(result: Promise<{ status: string; id?: Id }>) {
  const done = await result;
  if (done.status !== "done") throw new Error(`Not created: ${JSON.stringify(done)}`);
  return done.id!;
}
const place = (t: T, customer = "ana") => created(t.run((ctx) => order.create(ctx, { customer }, { type: "PLACE" })));
const send = (t: T, id: GenericId<"orders">, event: Parameters<typeof order.send>[2]) => t.run((ctx) => order.send(ctx, id, event));
const orderState = (t: T, id: GenericId<"orders">) => t.run(async (ctx) => (await ctx.db.get("orders", id))!.state);
const states = (t: T) => t.run(async (ctx) => (await ctx.db.query("orders").collect()).map((row) => row.state));
const kinds = async (t: T) => (await states(t)).map((state) => state.kind).reduce<Record<string, number>>((all, kind) => ({ ...all, [kind]: (all[kind] ?? 0) + 1 }), {});
const setBug = (t: T, name: string, broken: boolean) =>
  t.run(async (ctx) => {
    const bug = (await ctx.db.query("bugs").collect()).find((row) => row.name === name);
    if (bug) await ctx.db.patch("bugs", bug._id, { broken });
    else await ctx.db.insert("bugs", { name, broken });
  });
// Orders in brewing, all due at once: placed, given their shots, and started in one mutation.
const brewing = (t: T, count: number, shots: number, customer = "ana") =>
  t.run(async (ctx) => {
    const ids: GenericId<"orders">[] = [];
    for (let index = 0; index < count; index++) {
      const id = await created(order.create(ctx, { customer: `${customer}${index}` }, { type: "PLACE" }));
      for (let shot = 1; shot < shots; shot++) await order.send(ctx, id, { type: "ADD_SHOT" });
      await order.send(ctx, id, { type: "START", barista: "sam" });
      ids.push(id);
    }
    return ids;
  });

// The scheduled functions that ran, by name: the app's own, and the Batch Worker's (its loop and monitor).
async function counts(t: T) {
  type Job = { name: string; state: { kind: string } };
  const ran = (jobs: Job[], into: Record<string, number>) => {
    for (const job of jobs) if (job.state.kind === "success" || job.state.kind === "failed") into[job.name] = (into[job.name] ?? 0) + 1;
    return into;
  };
  const inComponent = (t as unknown as { runInComponent<R>(path: string, fn: (ctx: Ctx) => Promise<R>): Promise<R> }).runInComponent;
  const app = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()) as Job[]);
  const worker = await inComponent("batchWorker", async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()) as Job[]);
  return ran(worker, ran(app, {}));
}
const pendingJobs = async (t: T) => {
  const inComponent = (t as unknown as { runInComponent<R>(path: string, fn: (ctx: Ctx) => Promise<R>): Promise<R> }).runInComponent;
  const app = await t.run(async (ctx) => (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.state.kind === "pending").map((job) => job.name));
  const worker = await inComponent("batchWorker", async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect()).filter((job) => job.state.kind === "pending").map((job) => job.name),
  );
  return { app, worker };
};

describe("an order's timers", () => {
  test("nobody starts it: the worker refunds it two minutes after it's placed", async () => {
    const t = initCoffeeTest();
    const placedAt = Date.now();
    const id = await place(t);
    // The library filled startBy from `after`: the effect returned none.
    expect(await orderState(t, id)).toEqual({ kind: "waiting", shots: 1, startBy: placedAt + START_WITHIN_MS });
    const asked = await t.run((ctx) => order.inspect(ctx, id));
    expect(asked?.timers).toEqual([{ event: "NOBODY_STARTED", dueAt: placedAt + START_WITHIN_MS }]);
    await advance(t, START_WITHIN_MS - 1_000);
    expect((await orderState(t, id)).kind).toBe("waiting");
    await advance(t, 1_000);
    expect(await orderState(t, id)).toEqual({ kind: "refunded", reason: "Nobody started it." });
    expect((await historyOf(t, components.stateMachines, "order", id)).map(({ event, to, by, at }) => [event, to, by, at - placedAt])).toEqual([
      ["PLACE", "waiting", "customer", 0],
      ["NOBODY_STARTED", "refunded", "timer", START_WITHIN_MS],
    ]);
    console.log("COUNT nobody-starts", JSON.stringify(await counts(t)));
  });

  test("started at one minute: nothing fires at two, and it's ready three minutes after it started", async () => {
    const t = initCoffeeTest();
    const id = await place(t);
    await advance(t, 60_000);
    const startedAt = Date.now();
    await send(t, id, { type: "START", barista: "sam" });
    expect(await orderState(t, id)).toEqual({ kind: "brewing", shots: 1, barista: "sam", brewedBy: startedAt + BREW_MS });
    await advance(t, 60_000);
    expect((await orderState(t, id)).kind).toBe("brewing");
    await advance(t, BREW_MS - 60_000 - 1_000);
    expect((await orderState(t, id)).kind).toBe("brewing");
    await advance(t, 1_000);
    expect(await orderState(t, id)).toEqual({ kind: "ready", readyAt: startedAt + BREW_MS, collectBy: startedAt + BREW_MS + COLLECT_WITHIN_MS });
    expect((await historyOf(t, components.stateMachines, "order", id)).map(({ event, by }) => [event, by])).toEqual([
      ["PLACE", "customer"],
      ["START", "barista"],
      ["BREWED", "timer"],
    ]);
    console.log("COUNT started-at-one-minute", JSON.stringify(await counts(t)));
  });

  test("adding a shot keeps its place: startBy doesn't move", async () => {
    const t = initCoffeeTest();
    const id = await place(t);
    const { startBy } = (await orderState(t, id)) as { startBy: number };
    await advance(t, 30_000);
    for (let shot = 0; shot < 3; shot++) expect(await send(t, id, { type: "ADD_SHOT" })).toMatchObject({ status: "done", from: "waiting", to: "waiting" });
    expect(await send(t, id, { type: "ADD_SHOT" })).toEqual({ status: "rejected", code: "GUARD_BLOCKED", reasons: ["That's already four shots."] });
    expect(await orderState(t, id)).toEqual({ kind: "waiting", shots: 4, startBy });
    await advance(t, startBy - Date.now());
    expect((await orderState(t, id)).kind).toBe("refunded");
  });

  test("leaving a state leaves nothing behind: no job for the row, only the worker's own", async () => {
    const t = initCoffeeTest();
    const id = await place(t);
    await send(t, id, { type: "START", barista: "sam" });
    await advance(t, BREW_MS);
    expect((await orderState(t, id)).kind).toBe("ready");
    await send(t, id, { type: "COLLECT" });
    expect(await orderState(t, id)).toEqual({ kind: "collected", collectedAt: Date.now() });
    // The row has no timer field, the app has never scheduled anything, and the worker has its next run and its monitor.
    expect(Object.keys(await t.run(async (ctx) => (await ctx.db.get("orders", id))!))).toEqual(["_creationTime", "_id", "customer", "state"]);
    const pending = await pendingJobs(t);
    expect(pending.app).toEqual([]);
    expect(pending.worker.sort()).toEqual(["loop:loop", "monitor:monitor"]);
    expect(await t.run(async (ctx) => await ctx.db.system.query("_scheduled_functions").collect())).toEqual([]);
    // And it stays collected past every deadline it ever had.
    await advance(t, COLLECT_WITHIN_MS);
    expect((await orderState(t, id)).kind).toBe("collected");
  });
});

describe("rows a timer didn't exist for", () => {
  test("a migration writes deadlines with the raw db, and the worker delivers them within a heartbeat, the later ones on time", async () => {
    const t = initCoffeeTest();
    // Orders that have been brewing since before the BREWED timer existed: no brewedBy.
    const old = await t.run(async (ctx) => {
      const ids: GenericId<"orders">[] = [];
      for (const customer of ["bo", "cy", "di", "ed"]) ids.push(await ctx.db.insert("orders", { customer, state: { kind: "brewing", shots: 2, barista: "sam" } } as never));
      return ids;
    });
    // A live order, which registers the worker, and whose deadline nothing else should touch.
    const live = await place(t, "fay");
    const { startBy } = (await orderState(t, live)) as { startBy: number };
    // Rows with no deadline are no timer at all: nothing happens to them.
    await advance(t, 5_000);
    expect((await states(t)).filter((state) => state.kind === "brewing")).toHaveLength(4);
    // The migration, after the deploy that adds the timer: two long overdue, one due in 90 seconds, one in five minutes.
    const migratedAt = Date.now();
    const dues = [migratedAt - 600_000, migratedAt - 1_000, migratedAt + 90_000, migratedAt + 300_000];
    await t.run(async (ctx) => {
      for (const [index, id] of old.entries()) {
        const row = (await ctx.db.get("orders", id))!;
        await ctx.db.patch("orders", id, { state: { ...row.state, brewedBy: dues[index] } as never });
      }
    });
    // Nothing pinged the worker, so it sees them on its heartbeat: at most a minute.
    await advance(t, timerLimits.heartbeatMs);
    expect((await orderState(t, old[0])).kind).toBe("ready");
    expect((await orderState(t, old[1])).kind).toBe("ready");
    expect(await orderState(t, old[2])).toMatchObject({ kind: "brewing", brewedBy: dues[2] });
    expect(await orderState(t, live)).toEqual({ kind: "waiting", shots: 1, startBy });
    // The later ones fire at their deadline, not a heartbeat after it.
    await advance(t, dues[2] - Date.now() - 1_000);
    expect((await orderState(t, old[2])).kind).toBe("brewing");
    await advance(t, 1_000);
    expect(await orderState(t, old[2])).toEqual({ kind: "ready", readyAt: dues[2], collectBy: dues[2] + COLLECT_WITHIN_MS });
    await advance(t, dues[3] - Date.now() - 1_000);
    expect((await orderState(t, old[3])).kind).toBe("brewing");
    await advance(t, 1_000);
    expect(await orderState(t, old[3])).toMatchObject({ kind: "ready", readyAt: dues[3] });
    // The live order went its own way, on its own deadline.
    expect(await orderState(t, live)).toEqual({ kind: "refunded", reason: "Nobody started it." });
    const refunded = (await historyOf(t, components.stateMachines, "order", live)).find((fact) => fact.event === "NOBODY_STARTED");
    expect(refunded?.at).toBe(startBy);
    console.log("COUNT migration", JSON.stringify(await counts(t)));
  });
});

describe("timers that repeat, and ones that fail", () => {
  test("a timer with `after` on a state that stays put re-arms itself", async () => {
    const t = initCoffeeTest();
    // An order first, so the worker is asleep until its next heartbeat when the grinder comes on: its first check, under
    // a heartbeat away, pings the worker awake.
    await place(t);
    await advance(t, 10_000);
    const onAt = Date.now();
    const id = await created(t.run((ctx) => grinder.create(ctx, { name: "Mazzer" }, { type: "SWITCH_ON" })));
    const state = () => t.run(async (ctx) => (await ctx.db.get("grinders", id))!.state);
    expect(await state()).toEqual({ kind: "on", checks: 0, checkBy: onAt + CHECK_EVERY_MS });
    await advance(t, CHECK_EVERY_MS);
    expect(await state()).toEqual({ kind: "on", checks: 1, checkBy: onAt + 2 * CHECK_EVERY_MS });
    await advance(t, 2 * CHECK_EVERY_MS);
    expect(await state()).toEqual({ kind: "on", checks: 3, checkBy: onAt + 4 * CHECK_EVERY_MS });
    await t.run((ctx) => grinder.send(ctx, id, { type: "SWITCH_OFF" }));
    await advance(t, 3 * CHECK_EVERY_MS);
    expect(await state()).toEqual({ kind: "off" });
    expect((await historyOf(t, components.stateMachines, "grinder", id)).map(({ event }) => event)).toEqual(["SWITCH_ON", "CHECK", "CHECK", "CHECK", "SWITCH_OFF"]);
  });

  test("a step that leaves its deadline in the past is a failure: the row is unchanged, and the rest of the batch is delivered", async () => {
    const t = initCoffeeTest();
    const countBy = Date.now() + 90_000;
    const open = (name: string) => created(t.run((ctx) => till.create(ctx, { name }, { type: "OPEN", countBy })));
    const [jammed, good] = [await open("jammed"), await open("good")];
    const state = (id: GenericId<"tills">) => t.run(async (ctx) => (await ctx.db.get("tills", id))!.state);
    await advance(t, 90_000);
    expect(await state(good)).toEqual({ kind: "open", counts: 1, countBy: countBy + COUNT_EVERY_MS });
    expect(await state(jammed)).toEqual({ kind: "open", counts: 0, countBy });
    expect(await failing(t)).toEqual([
      {
        ...{ machine: "till", subject: jammed, event: "COUNT", dueAt: countBy, attempts: 1, retryAt: countBy + 60_000 },
        error: expect.stringContaining("till's COUNT timer fired, and the row is still open with countBy in the past"),
      },
    ]);
    // Its history has only the opening: the failed step was undone.
    expect((await historyOf(t, components.stateMachines, "till", jammed)).map(({ event }) => event)).toEqual(["OPEN"]);
    // inspect still shows it, overdue.
    expect((await t.run((ctx) => till.inspect(ctx, jammed)))?.timers).toEqual([{ event: "COUNT", dueAt: countBy }]);
    // Closed, it has no deadline: its failure is stale, and the loop clears it when it next wakes.
    await t.run((ctx) => till.send(ctx, jammed, { type: "CLOSE" }));
    await advance(t, timerLimits.heartbeatMs);
    expect(await failing(t)).toEqual([]);
    expect(await state(jammed)).toEqual({ kind: "closed" });
  });

  test("an effect that throws is recorded, retried after a backoff, and heals once the bug is fixed", async () => {
    const t = initCoffeeTest();
    await setBug(t, "frother", true);
    const [big] = await brewing(t, 1, 4, "big");
    const small = await brewing(t, 2, 1, "small");
    const { brewedBy } = (await orderState(t, big)) as { brewedBy: number };
    await advance(t, BREW_MS);
    for (const id of small) expect((await orderState(t, id)).kind).toBe("ready");
    expect(await orderState(t, big)).toEqual({ kind: "brewing", shots: 4, barista: "sam", brewedBy });
    const first = await failing(t);
    expect(first).toEqual([{ machine: "order", subject: big, event: "BREWED", dueAt: brewedBy, error: expect.stringContaining("The frother jammed on a four-shot order."), attempts: 1, retryAt: brewedBy + 60_000 }]);
    // A minute later it's tried again, and fails again: the next try is five minutes after that.
    await advance(t, 60_000);
    expect(await failing(t)).toMatchObject([{ attempts: 2, retryAt: brewedBy + 60_000 + 300_000 }]);
    expect((await orderState(t, big)).kind).toBe("brewing");
    // The fix deploys. The row heals at its next try, on its own.
    await setBug(t, "frother", false);
    await advance(t, 300_000 - 1_000);
    expect((await orderState(t, big)).kind).toBe("brewing");
    await advance(t, 1_000);
    expect(await orderState(t, big)).toEqual({ kind: "ready", readyAt: brewedBy + 360_000, collectBy: brewedBy + 360_000 + COLLECT_WITHIN_MS });
    expect(await failing(t)).toEqual([]);
  });

  test(`once ${timerLimits.failingCap} rows fail on one timer, it isn't scanned until retryTimers`, async () => {
    const t = initCoffeeTest();
    await setBug(t, "frother", true);
    const big = await brewing(t, timerLimits.failingCap + 5, 4, "big");
    const [small] = await brewing(t, 1, 1, "small");
    await advance(t, BREW_MS);
    expect(await failing(t)).toHaveLength(timerLimits.failingCap);
    // The timer is paused: the five big orders never tried, and the small one behind them, wait.
    expect(await kinds(t)).toEqual({ brewing: big.length + 1 });
    expect((await orderState(t, small)).kind).toBe("brewing");
    // Past the first retry: still paused, nothing tried again.
    await advance(t, 120_000);
    expect((await failing(t)).every((failure) => failure.attempts === 1)).toBe(true);
    expect(await kinds(t)).toEqual({ brewing: big.length + 1 });
    // Fixed, and retried: every row goes through.
    await setBug(t, "frother", false);
    expect(await t.mutation(retryTimers, { machine: "order", event: "BREWED" })).toBe(timerLimits.failingCap);
    await advance(t, 1_000);
    expect(await kinds(t)).toEqual({ ready: big.length + 1 });
    expect(await failing(t)).toEqual([]);
  });
});

describe("many at once", () => {
  test("300 orders due in the same instant are all delivered", async () => {
    const t = initCoffeeTest();
    await t.run(async (ctx) => {
      for (let index = 0; index < 300; index++) await order.create(ctx, { customer: `c${index}` }, { type: "PLACE" });
    });
    const before = await counts(t);
    await advance(t, START_WITHIN_MS - 1_000);
    expect(await kinds(t)).toEqual({ waiting: 300 });
    const waited = await counts(t);
    // `advance` runs three rounds of scheduled functions at each instant, and the loop delivers one batch a round, all at
    // the deadline on the fake clock: a little longer lets it drain.
    await advance(t, 1_000);
    expect((await kinds(t)).refunded).toBeGreaterThan(0);
    await advance(t, 1_000);
    expect(await kinds(t)).toEqual({ refunded: 300 });
    const after = await counts(t);
    const burst = Object.fromEntries(Object.entries(after).map(([name, count]) => [name, count - (waited[name] ?? 0)]));
    console.log("COUNT burst-300 placing", JSON.stringify(before));
    console.log("COUNT burst-300 waiting-2-min", JSON.stringify(waited));
    console.log("COUNT burst-300 delivering", JSON.stringify(burst), "loop runs per 100 timers:", ((burst["loop:loop"] ?? 0) / 3).toFixed(1));
    console.log("COUNT burst-300 total", JSON.stringify(after));
  });
});

describe("the catalog's checks", () => {
  const cup = v.union(v.object({ kind: v.literal("full"), drinkBy: v.number() }), v.object({ kind: v.literal("empty") }));
  const shop = defineSchema({
    // A timer with only `after`, which a timer field could keep, but a deadline loop can't find.
    mugs: defineTable({ state: cup, stateTimers: machineTimers }),
    // A deadline with no index to find it by.
    cups: defineTable({ state: cup }),
    // An index, but a timer whose event can be refused.
    jugs: defineTable({ state: cup }).index("by_state_drinkBy", ["state.kind", "state.drinkBy"]),
  });
  const rules = (table: string, timer: object, on: object) => ({
    name: table.slice(0, -1),
    table,
    callers: { anyone: "Anyone can." },
    events: { anyone: { POUR: {}, DRINK: {} } },
    guards: { thirsty: "Nobody's thirsty." },
    states: { start: { on: { POUR: { to: "full", effect: "pour" } } }, full: { timers: { COLD: timer }, on: { DRINK: { to: "empty" }, ...on } }, empty: {} },
  });
  const code = { callers: { anyone: () => true }, guards: { thirsty: () => true }, effects: { pour: async () => ({ kind: "full", drinkBy: Date.now() + 1_000 }) } };
  const builders = { mutation: mutationGeneric, internalMutation: internalMutationGeneric, internalQuery: internalQueryGeneric };
  const fake = makeFunctionReference("fake:fn") as never;
  const define = (catalogTimers: boolean) => {
    const mug = defineMachine(shop, rules("mugs", { after: 1_000 }, { COLD: { to: "empty" } }) as never, code as never);
    const cupMachine = defineMachine(shop, rules("cups", { at: "drinkBy" }, { COLD: { to: "empty" } }) as never, code as never);
    const jug = defineMachine(shop, rules("jugs", { at: "drinkBy", after: 1_000 }, { COLD: { to: "empty", guard: "thirsty" } }) as never, code as never);
    try {
      defineMachines(shop, [mug, cupMachine, jug], { ...builders, deliver: fake, component: fake, ...(catalogTimers ? { timers: { worker: fake, work: fake, run: fake } } : {}) });
      return "";
    } catch (error) {
      return (error as Error).message;
    }
  };

  test("a timer with only `after`, a missing index, and a timer's event that can be refused are each a problem", () => {
    const problems = define(true);
    expect(problems).toContain("mug's full has timer COLD with only `after`: each timer names the deadline field in its state that holds when it's due");
    expect(problems).toContain('cups needs an index for cup\'s COLD timer, so the loop finds the rows due: add `.index("by_state_drinkBy", ["state.kind", "state.drinkBy"])`.');
    expect(problems).toContain("jug's full takes COLD from a timer, so it always needs somewhere to go: end its choices with one that has no guard.");
    expect(problems).not.toContain("jugs needs an index");
  });

  test("without the catalog's `timers`, a deadline timer needs a timer field, as before", () => {
    const problems = define(false);
    expect(problems).toContain("cup has timers, so cups needs `stateTimers: machineTimers` beside state, or pass the catalog `timers`");
    expect(problems).not.toContain("mug has timers");
    expect(problems).not.toContain("needs an index");
  });

  test("the worker has one name, and the catalog reports pending deadlines from the state", async () => {
    expect(TIMER_WORKER).toBe("stateMachines:timers");
    const t = initCoffeeTest();
    const id = await place(t);
    const internal = await t.run(async (ctx) => {
      const { asInternal } = await import("../../test.js");
      const inner = await asInternal(machines, ctx);
      return { survey: await order.survey(inner, id), armed: await order.armTimers(inner, id) };
    });
    const { startBy } = (await orderState(t, id)) as { startBy: number };
    expect(internal.survey?.timers).toEqual([{ event: "NOBODY_STARTED", dueAt: startBy }]);
    expect(internal.armed).toEqual([{ event: "NOBODY_STARTED", dueAt: startBy }]);
  });
});

describe("the types of a deadline the library owns", () => {
  test("entering a state whose only data is a deadline the library owns needs no effect, and an effect may leave such a deadline out", () => {
    const kettle = defineMachine(
      kettles(),
      {
        name: "kettle",
        table: "kettles",
        callers: { anyone: "Anyone can." },
        events: { anyone: { BOIL: {} } },
        states: {
          start: { on: { BOIL: { to: "boiling" } } },
          boiling: { timers: { DONE: { at: "doneBy", after: 90_000 } }, on: { DONE: { to: "off", effect: "switchOff" } } },
          off: { timers: { REBOIL: { at: "boilBy" } }, on: { REBOIL: { to: "boiling" } } },
        },
      },
      {
        callers: { anyone: () => true },
        // boilBy is this effect's to set: it has no `after`.
        effects: { switchOff: async () => ({ kind: "off", boils: 1, boilBy: Date.now() + 1_000 }) },
      },
    );
    expect(kettle.manifest.states.find((state) => state.kind === "boiling")?.timers).toEqual([{ event: "DONE", at: "doneBy", after: 90_000 }]);
  });
});

// Checked by tsc, never run: what the types refuse.
export function refusedByTypes() {
  defineMachine(
    kettles(),
    {
      name: "kettle",
      table: "kettles",
      callers: { anyone: "Anyone can." },
      events: { anyone: { BOIL: {} } },
      states: {
        start: { on: { BOIL: { to: "boiling" } } },
        boiling: { timers: { DONE: { at: "doneBy", after: 90_000 } }, on: { DONE: { to: "off", effect: "switchOff" } } },
        off: {
          timers: { REBOIL: { at: "boilBy" } },
          on: {
            REBOIL: { to: "boiling" },
          },
        },
      },
    },
    {
      callers: { anyone: () => true },
      // @ts-expect-error an effect must return a deadline its timer has no `after` for.
      effects: { switchOff: async () => ({ kind: "off", boils: 1 }) },
    },
  );
}
export function refusedByTypesToo() {
  const candles = defineSchema({ candles: defineTable({ state: v.union(v.object({ kind: v.literal("lit"), outBy: v.number() }), v.object({ kind: v.literal("out") })) }) });
  defineMachine(
    candles,
    {
      name: "candle",
      table: "candles",
      callers: { anyone: "Anyone can." },
      events: { anyone: { LIGHT: {} } },
      states: {
        start: {
          on: {
            // @ts-expect-error outBy has no `after`, so entering lit needs an effect that sets it.
            LIGHT: { to: "lit" },
          },
        },
        lit: { timers: { OUT: { at: "outBy" } }, on: { OUT: { to: "out" } } },
        out: {},
      },
    },
    { callers: { anyone: () => true } },
  );
}
function kettles() {
  return defineSchema({
    kettles: defineTable({ state: v.union(v.object({ kind: v.literal("boiling"), doneBy: v.number() }), v.object({ kind: v.literal("off"), boils: v.number(), boilBy: v.number() })) }),
  });
}
