# State machines for Convex

Write your app's lifecycles (an order, a build, a booking) as state machines that run inside your own Convex mutations. The rules are plain data, so the diagram is drawn from the same rules the code runs and can't drift from it. The state is a typed field on your own row, so you query it like any other field.

It's experimental: not on npm yet, and not used in production. The library is `convex/lib/machine.ts` and `convex/lib/mermaid.ts`, with a small `machineHistory` component in `convex/lib/history/`. The rest of `convex/` is an example app built on it.

## Why

Agents write most of the code now. A state machine gives you a picture of what they wrote that you can trust, because the picture is generated from the code that runs. You can see every state a project can be in, every way it can move, who can move it and why they might not be allowed, without reading the code.

And it's built for how Convex works:

- **The state lives on your row.** It's a union in your schema, one member per state, tagged with `kind`. Each state carries only its own data, so a combination that makes no sense can't be stored, and `state.kind` takes an ordinary index.
- **A step is one mutation.** Guards can read the database, effects write your tables, and the new state commits with them, or nothing does.
- **Asking is free.** `inspect` runs the same decision as `send` without writing, in a query, so a page can show what you can do next, and why not, reactively.

## Try it

```bash
npm install
npm run check            # types, tests, the lint rules, and the diagrams up to date
npm run check:examples   # the ten machines in examples/
npm run diagrams         # rewrite docs/diagrams.md from the machines
```

To run the example app on a local backend:

```bash
CONVEX_AGENT_MODE=anonymous npx convex dev --local-cloud-port 3300 --local-site-port 3301
npx convex run seed:seed   # Mia, 40 credits and two projects: prints their IDs
npx convex run --identity '{"subject":"mia"}' projects:send '{"projectId":"<project>","event":{"type":"BUILD"}}'
npx convex run projects:report '{"versionId":"<version>","event":{"type":"SUCCEEDED"},"reportId":"r1"}'
```

## How it looks

The example in `convex/` is Let's Build It, where kids build games by prompting an AI. A **project** goes from no app, to building, to ready, and through editing when the kid changes it. Each build is a **version**, with a 20-second watchdog, fallback models, and a refund if it fails.

### 1. The states, in your schema

```ts
// convex/states.ts
export const versionState = v.union(
  v.object({ kind: v.literal("building"), model }),
  v.object({ kind: v.literal("ready"), model, builtAt: v.number() }),
  v.object({ kind: v.literal("failed"), model, error: v.string(), refunded: v.number() }),
  v.object({ kind: v.literal("timedOut"), model, refunded: v.number() }),
  v.object({ kind: v.literal("cancelled"), refunded: v.number() }),
);

// convex/schema.ts
export default defineSchema({
  projects: defineTable({ accountId: v.id("accounts"), name: v.string(), nextNumber: v.number(), state: projectState }),
  versions: defineTable({ projectId: v.id("projects"), /* ... */ state: versionState, stateTimers: machineTimers }) // its timers, beside its state
    .index("by_project_state", ["projectId", "state.kind", "number"]),
});
```

### 2. The rules, then the code behind them

The first argument is the rules, as data. The second is the code that the names in the rules point at.

```ts
// convex/version.ts
export const version = defineMachine(schema, {
  name: "version",
  table: "versions",
  events: {
    server: { SUCCEEDED: {}, FAILED: { error: v.string() }, TRY_FALLBACK: {} }, // the build pipeline
    project: { BUILD: {}, CANCEL: {} },                                          // only its project sends these
  },
  guards: { hasFallbackModel: "There's no other model left to try." },
  states: {
    start: { on: { BUILD: { to: "building", effect: "firstModel" } } }, // how a row is born
    building: {
      timers: { TIMED_OUT: { after: BUILD_TIMEOUT_MS } },
      on: {
        SUCCEEDED: { to: "ready", effect: "finish", sends: [{ machine: "project", event: "BUILD_SUCCEEDED", onRefused: "ignore" }] },
        TIMED_OUT: { to: "timedOut", effect: "refundTimeout", sends: [{ machine: "project", event: "BUILD_FAILED", onRefused: "ignore" }] },
        TRY_FALLBACK: { guard: "hasFallbackModel", effect: "tryNextModel" }, // no `to`: stays building
        CANCEL: { to: "cancelled", effect: "refundCancel" },
        // FAILED, like TIMED_OUT
      },
    },
    ready: {}, failed: {}, timedOut: {}, cancelled: {}, // final: nothing more happens
  },
}, {
  guards: { hasFallbackModel: (_ctx, { state }) => nextModel(state.model) !== undefined },
  effects: {
    firstModel: async () => ({ kind: "building", model: MODELS[0] }),
    tryNextModel: async (_ctx, { state }) => ({ ...state, model: nextModel(state.model) ?? state.model }),
    finish: async (_ctx, { state }) => ({ kind: "ready", model: state.model, builtAt: Date.now() }),
    // refundTimeout, refundCancel: give the credits back, and return the next state
  },
  links: { "project.BUILD_SUCCEEDED": ({ row }) => row.projectId, "project.BUILD_FAILED": ({ row }) => row.projectId },
});
```

### 3. Wiring it up

Install the history component, then put every machine in one catalog, which checks them together when the app loads and makes the app's mutation builders.

```ts
// convex/convex.config.ts
const app = defineApp();
app.use(machineHistory); // from ./lib/history/convex.config
export default app;

// convex/machines.ts
export const machines: Machines<typeof schema> = defineMachines(schema, [project, version], {
  ...{ mutation, internalMutation }, // Convex's raw builders
  deliver: internal.machines.deliver,
  history: components.machineHistory,
});
export const deliver = machines.internalMutation({ args: deliveryArgs, handler: machines.deliver }); // timers and links

// convex/functions.ts: what app code imports instead of ./_generated/server
export const { mutation, internalMutation } = machines;
```

### 4. Calling it

```ts
// convex/projects.ts
export const send = mutation({
  args: { projectId: v.id("projects"), event: project.events.owner },
  returns: project.results.send,
  handler: async (ctx, { projectId, event }) => await project.send(ctx, projectId, event),
});

// What the kid can do next, and why not. Reactive, like any query.
export const nextSteps = query({
  args: { projectId: v.id("projects") },
  returns: project.results.inspect,
  handler: async (ctx, { projectId }) => await project.inspect(ctx, projectId),
});
```

### 5. The diagram

`npm run diagrams` draws every machine into [docs/diagrams.md](docs/diagrams.md), and `npm run check` fails if it's out of date. Here's the version:

```mermaid
stateDiagram-v2
  direction LR
  state "building" as building
  building : model
  state "ready" as ready
  ready : model, builtAt
  state "failed" as failed
  failed : model, error, refunded
  state "timedOut" as timedOut
  timedOut : model, refunded
  state "cancelled" as cancelled
  cancelled : refunded
  [*] --> building : BUILD from project / firstModel
  building --> ready : SUCCEEDED (server) / finish, sends BUILD_SUCCEEDED to project (ignore)
  building --> failed : FAILED(error) (server) / refundFailure, sends BUILD_FAILED to project (ignore)
  building --> timedOut : TIMED_OUT after 20 seconds / refundTimeout, sends BUILD_FAILED to project (ignore)
  building --> building : TRY_FALLBACK (server) [hasFallbackModel] / tryNextModel
  building --> cancelled : CANCEL from project / refundCancel
  ready --> [*]
  failed --> [*]
  timedOut --> [*]
  cancelled --> [*]
```

## The pieces

- **Events, by who sends them.** A role (`owner`), `server` (internal code), another machine, or a timer. A role comes with the sentence a refused caller gets, and its check runs before any guard.
- **Guards** are named in the rules with their "why not", and get a database reader and who's asking. A list of transitions for one event is tried in order: `[1. retriesLeft]`, then `[else]`.
- **Effects** return the whole next state, typed as the state the transition enters. They can write your tables (the refund), never a machine's state.
- **A row is born by an event.** `create(ctx, fields, event)` runs the `start` transition. A transition can also `creates` rows of another machine, as a project's BUILD creates a version.
- **Links** tell another machine about a step, once it's saved. `rollback` means both steps happen or neither does. `ignore` means a refusal over there doesn't undo this step, and history records why. A bug over there fails this step either way, so it gets retried once it's fixed.
- **Timers** are events the clock sends: `after` a delay, or `at` a time in the state's data. A machine with timers keeps them on its row, in `stateTimers` beside its state: each one's event, due time and scheduled job. Leaving a state cancels them. A timer whose step throws stays pending, and `failedTimers` and `rearmTimer` are there for an operator.
- **History** is a fact per step, kept by the `machineHistory` component and read with `machine.history(ctx, id, { paginationOpts })`. Each step makes one call to it. Turn it off per machine with `history: false`: then nothing is recorded, the machine never calls the component, and its refusals go to the logs.
- **Deleting** a row is a transition into a final state. `purge` is for operators, and `ctx.db.delete` on a machine's table is refused.
- **The write guard.** The app's builders give a `ctx.db` that can't write a machine's state: a type error, an error at runtime, and a lint rule for casts. `server` events and `purge` need the `internalMutation` builder's ctx.

## API

```ts
// rules:      { name, table, field?, history?: false, callers?: { [role]: whyNot }, guards?: { [name]: whyNot },
//               events: { [role | "server" | machine]: { [EVENT]: payload } }, states: { start: { on }, [kind]: { timers?, on? } } }
// a timer:    { [EVENT]: { after: ms } | { at: "requiredNumberField" } }
// on:         { [EVENT]: transition | transition[] }, a list tried in order, never empty
// transition: { to?, guard?, effect?, sends?: [{ machine, event, onRefused: "rollback" | "ignore" }], creates?: { machine, event } }
// code:       callers: { [role]: (ctx, { id, row }) => boolean },  guards: { [name]: (ctx, { id, row, state, event, from }) => boolean },
//             effects: { [name]: async (ctx, { id, row, state, event, from, to, create }) => nextState },
//             links: { "machine.EVENT": ({ db, id, row, state, next, event }) => id | id[] }

await project.create(ctx, fields, event)     // done { id, from: "start", to } or rejected { code, reasons }
await project.send(ctx, id, event)           // done { from, to, created } or rejected { code, reasons }
await project.inspect(ctx, id, eventsToTry?) // { kind, events this caller may send, timers }, or null
await project.purge(ctx, id, { force? })     // internal ctx only: deletes a row in a final state, and cancels its timers
await project.history(ctx, id, { paginationOpts, order? }) // its history, oldest first, from the component
project.events.owner, project.startEvents.owner // validators for an endpoint's args
project.results.send                         // validators for its `returns`: create, send and inspect
machines.failedTimers(ctx), machines.rearmTimer(ctx, { machine, id, event }), machines.pruneHistory(ctx, { before }) // internal ctx only
// Refusals: NOT_ALLOWED, NOT_ACCEPTED, GUARD_BLOCKED. Thrown: ConvexError({ code, message }). A wiring mistake throws when the app loads.
```

## Patterns

- **A field every state shares, that only the machine may change** (a subscription's `plan`). Put it in every member of the union with a shared spread, `{ kind: v.literal("active"), ...billing }`. It's then state: the write guard protects it, and only an event changes it.
- **Children at birth.** A start can't create, as its row doesn't exist yet. Create the parent, then send it an init event whose transition `creates` the children, in the same mutation.
- **One event from several senders.** For people, a role whose check ORs (`staff: isOwner || isAdmin`). For machines, two event names sharing one transition constant: `on: { DISCARD: discard, POST_ARCHIVED: discard }`.
- **A wide fan-out.** One step sends 100 links at most. To tell more rows than that, have the effect schedule an internal mutation that sends a server event to one page of rows and schedules the next.
- **Webhook dedupe.** Keep the provider's event ID once the step is done, as `projects.report` does, so a retry is dropped and a refused report can run again.
- **Suspend and restore.** Keep the state to go back to in the suspended state's data, and give the restoring event a guarded list, one guard per state it can return to.

## Not supported

| | What to do instead |
| --- | --- |
| Parallel regions | Two machines on one row, each on its own `<name>State` field |
| History states | Keep the state to go back to in the data, with a guarded list |
| Entry and exit effects | Do the work in each transition's effect. Timers are armed on entry and cancelled on exit |
| `always` (eventless) transitions | A guarded list on the event that leads there |
| Compound states and shared transitions | A constant spread into each state's `on` |
| A link with a payload | The receiver reads the sender's row by `from.id` |
| An effect calling `ctx.runMutation` | Use `sends`, which the library delivers |
| Invoking a service | The effect schedules an action, and the action reports back through an internal mutation (`projects.report`) |

## More

- [eslint-rules/](eslint-rules/README.md): the lint rules that keep the design intact when an agent is in a hurry.
- [examples/business](examples/business/README.md): an order, a subscription, a document approval, a support ticket and an AI job queue.
- [examples/coordination](examples/coordination/README.md): a booking, a game lobby, scheduled publishing, KYC checks and delivery dispatch.

## Layout

```
convex/
  lib/machine.ts        the library
  lib/mermaid.ts        the diagrams, from the machines
  lib/history/          the machineHistory component
  convex.config.ts      installs it
  states.ts, schema.ts  the example's states and schema
  project.ts, version.ts  its two machines
  machines.ts           the catalog, the delivery mutation, and the operator's functions
  functions.ts          the app's mutation builders
  projects.ts           the example's endpoints
  *.test.ts             the tests; fixtures/ has test-only machines
eslint-rules/           the lint rules and their tests
examples/               ten more machines, in two apps
scripts/diagrams.ts     writes docs/diagrams.md
```
