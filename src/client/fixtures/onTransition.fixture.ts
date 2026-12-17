import { componentsGeneric, defineSchema, defineTable, makeFunctionReference, type DataModelFromSchemaDefinition } from "convex/server";
import { v, type GenericId } from "convex/values";
import { customCtx, customMutation } from "convex-helpers/server/customFunctions";
import type { ComponentApi } from "../../component/_generated/component.js";
import { defineMachine, defineMachines, type TransitionCtx, type TransitionInfo } from "../machine.js";

export const schema = defineSchema({
  orders: defineTable({
    owner: v.string(),
    state: v.union(
      v.object({ kind: v.literal("open"), dueAt: v.number(), count: v.number() }),
      v.object({ kind: v.literal("done"), reason: v.string() }),
    ),
  }).index("by_state_dueAt", ["state.kind", "state.dueAt"]),
  items: defineTable({
    orderId: v.id("orders"),
    state: v.union(v.object({ kind: v.literal("ready") })),
  }),
  lamps: defineTable({
    name: v.string(),
    powerState: v.union(v.object({ kind: v.literal("off") }), v.object({ kind: v.literal("on") })),
    colorState: v.union(v.object({ kind: v.literal("white") }), v.object({ kind: v.literal("warm") })),
  }),
});

type DM = DataModelFromSchemaDefinition<typeof schema>;
type OpenState = { kind: "open"; dueAt: number; count: number };

export const probe = {
  onTransition: async (_ctx: TransitionCtx<DM>, _info: TransitionInfo): Promise<void> => {},
  job: async (_note: string): Promise<void> => {},
  stayOpen: () => false,
  keepOpen: async (state: OpenState): Promise<OpenState> => ({ ...state, count: state.count + 1 }),
  targets: (_id: string): GenericId<"orders">[] => [],
  emitted: [] as { name: string; data: Record<string, unknown> }[],
};

export const item = defineMachine(
  schema,
  {
    name: "item",
    table: "items",
    history: false,
    events: { order: { BORN: {} } },
    states: {
      start: { on: { BORN: { to: "ready" } } },
      ready: {},
    },
  },
  {},
);

export const order = defineMachine(
  schema,
  {
    name: "order",
    table: "orders",
    callers: { owner: "Only the owner can do that." },
    events: {
      owner: {
        CREATE: { dueAt: v.number() },
        BUMP: {},
        CLOSE: { reason: v.string() },
        SPAWN: { failAfter: v.optional(v.boolean()) },
        LINK_ROLLBACK: {},
        LINK_IGNORE: {},
      },
      server: { FORCE_CLOSE: {} },
      order: { FORWARD: {} },
    },
    guards: { underLimit: "Already at limit.", stayOpen: "Staying open." },
    states: {
      start: { on: { CREATE: { to: "open", effect: "open", job: "afterCreate" } } },
      open: {
        timers: { EXPIRE: { at: "dueAt" } },
        on: {
          BUMP: { guard: "underLimit", effect: "bump", job: "afterStep" },
          CLOSE: { to: "done", effect: "close" },
          SPAWN: { effect: "spawn", creates: { machine: "item", event: "BORN" } },
          LINK_ROLLBACK: { effect: "bump", sends: [{ machine: "order", event: "FORWARD", onRefused: "rollback" }] },
          LINK_IGNORE: { effect: "bump", sends: [{ machine: "order", event: "FORWARD", onRefused: "ignore" }] },
          FORWARD: { guard: "underLimit", effect: "bump", sends: [{ machine: "order", event: "FORWARD", onRefused: "rollback" }] },
          FORCE_CLOSE: { to: "done", effect: "forceClose" },
          EXPIRE: [
            { guard: "stayOpen", effect: "keepOpen" },
            { to: "done", effect: "expire", job: "afterStep", sends: [{ machine: "order", event: "FORWARD", onRefused: "ignore" }] },
          ],
        },
      },
      done: {},
    },
  },
  {
    callers: { owner: async (ctx, { row }) => (await ctx.auth.getUserIdentity())?.subject === row.owner },
    guards: { underLimit: (_ctx, { state }) => state.count < 2, stayOpen: () => probe.stayOpen() },
    effects: {
      open: async (_ctx, { event }) => ({ kind: "open", dueAt: event.dueAt, count: 0 }),
      bump: async (_ctx, { state }) => ({ ...state, count: state.count + 1 }),
      close: async (_ctx, { event }) => ({ kind: "done", reason: event.reason }),
      forceClose: async () => ({ kind: "done", reason: "forced" }),
      spawn: async (_ctx, { id, state, event, create }) => {
        await create(item, { orderId: id }, { type: "BORN" });
        if (event.failAfter) throw new Error("parent failed after create");
        return { ...state, count: state.count + 1 };
      },
      keepOpen: async (_ctx, { state }) => await probe.keepOpen(state),
      expire: async () => ({ kind: "done", reason: "expired" }),
    },
    jobs: {
      afterCreate: async (_ctx, { id }) => await probe.job(`create:${id}`),
      afterStep: async (_ctx, { id, event }) => await probe.job(`step:${id}:${event.type}`),
    },
    links: {
      "order.FORWARD": ({ id }) => probe.targets(id),
    },
  },
);

export const power = defineMachine(
  schema,
  {
    name: "power",
    table: "lamps",
    field: "powerState",
    history: false,
    callers: { anyone: "Anyone can." },
    events: { anyone: { INSTALL: {}, SWITCH: {} } },
    states: {
      start: { on: { INSTALL: { to: "off" } } },
      off: { on: { SWITCH: { to: "on" } } },
      on: {},
    },
  },
  { callers: { anyone: () => true } },
);

export const color = defineMachine(
  schema,
  {
    name: "color",
    table: "lamps",
    field: "colorState",
    history: false,
    callers: { anyone: "Anyone can." },
    events: { anyone: { INSTALL: {}, WARM: {} } },
    states: {
      start: { on: { INSTALL: { to: "white" } } },
      white: { on: { WARM: { to: "warm" } } },
      warm: {},
    },
  },
  { callers: { anyone: () => true } },
);

const ref = (name: string) => makeFunctionReference(`fixtures/onTransition.fixture:${name}`) as never;
export const machines = defineMachines(schema, [order, item, power, color], {
  component: (componentsGeneric() as unknown as { stateMachines: ComponentApi }).stateMachines,
  functions: { deliverEvent: ref("deliverEvent"), findDueTimers: ref("findDueTimers"), deliverDueTimers: ref("deliverDueTimers") },
  onTransition: (ctx, info) => probe.onTransition(ctx, info),
});

export const { deliverEvent, findDueTimers, deliverDueTimers, listFailingTimers, retryFailingTimers } = machines.defineFunctions();

const viewer = machines.defineViewer({ read: () => true, send: () => true });
export const { sendEvent: viewerSend, createRow: viewerCreate } = viewer.defineFunctions();

export const countOrders = machines.internalQuery({
  args: {},
  handler: async (ctx) => (await ctx.db.query("orders").collect()).length,
});

export const closeWithTelemetry = customMutation(
  machines.mutation as never,
  customCtx(() => ({
    traceId: "trace-123",
    emit: (name: string, data: Record<string, unknown>) => {
      probe.emitted.push({ name, data });
    },
  })) as never,
)({
  args: { id: v.id("orders"), reason: v.string() },
  handler: async (ctx: Parameters<typeof order.send>[0], { id, reason }: { id: GenericId<"orders">; reason: string }) =>
    await order.send(ctx, id, { type: "CLOSE", reason }),
} as never);

export const forceCloseInternal = machines.internalMutation({
  args: { id: v.id("orders") },
  handler: async (ctx, { id }) => await order.send(ctx, id, { type: "FORCE_CLOSE" }),
});

export const bumpCatchingError = machines.mutation({
  args: { id: v.id("orders") },
  handler: async (ctx, { id }) => {
    try {
      await order.send(ctx, id, { type: "BUMP" });
      return "ok";
    } catch {
      return "caught";
    }
  },
});

export const createCatchingError = machines.mutation({
  args: { owner: v.string(), dueAt: v.number() },
  handler: async (ctx, { owner, dueAt }) => {
    try {
      await order.create(ctx, { owner }, { type: "CREATE", dueAt });
      return "ok";
    } catch {
      return "caught";
    }
  },
});
