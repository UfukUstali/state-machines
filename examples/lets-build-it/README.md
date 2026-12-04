# Let's Build It

A bigger example, on two linked machines: kids build games by prompting an AI. A **project** goes from no app, to building, to ready, and through editing when the kid changes it. Each build is a **version**, with a 20-second watchdog, fallback models, and a refund if it fails. It installs `@convex-dev/state-machines` the way any app would.

## Running it

Run `npm install` at the repo root first: this folder's package resolves to the root's. Then, from here:

```bash
npm run dev        # an anonymous local backend on 3300/3301
npx convex run seed:seed   # Mia, 40 credits and two projects: prints their IDs
npx convex run --identity '{"subject":"mia"}' projects:send '{"projectId":"<project>","event":{"type":"BUILD"}}'
npx convex run projects:report '{"versionId":"<version>","event":{"type":"SUCCEEDED"},"reportId":"r1"}'
npm run diagrams   # rewrite docs/diagrams.md from the machines
```

The tests run from the repo root, with every other suite: `npm test`.

## Seeing it

The viewer (`viewer/`, at the repo root) draws these machines from the rules they run, with the real rows on them. It reads through `convex/viewer.ts`, which answers nothing until this deployment's environment turns it on:

```bash
npx convex env set MACHINES_VIEWER 1        # the viewer's reads
npx convex env set MACHINES_VIEWER_SEND 1   # "try it": send events from the page, past the roles' checks. Dev only
npx convex run seed:reset && npx convex run seed:spread   # four kids, a dozen projects at different points
npx convex run seed:kick                    # start two builds again, to watch the 20-second watchdog
cd ../../viewer && npm install && npm run dev   # http://localhost:5191
```

## Files

- `convex/states.ts`, `convex/schema.ts`: the two state unions, and the tables they're on. A version's watchdog deadline is `timeoutAt` in its `building` state, with the index the timers' loop reads.
- `convex/project.ts`, `convex/version.ts`: the two machines, their rules then the code behind them.
- `convex/machines.ts`: the catalog, and in one line from `machines.defineFunctions()`, the delivery mutation, the timers' loop (`findDueTimers` and `deliverDueTimers`, which the component's loop calls), and the operator's `listFailingTimers`, `retryFailingTimers`, `wakeTimerLoop` and `pruneHistory`.
- `convex/functions.ts`: the guarded `mutation` and `internalMutation`, and the branded `internalQuery`, which the app's code imports.
- `convex/projects.ts`: the endpoints: create a project, send it an event, the pipeline's reports, what the kid can do next, and its history.
- `convex/viewer.ts`: the viewer's functions, behind `MACHINES_VIEWER` and `MACHINES_VIEWER_SEND`.
- `convex/crons.ts`: every five minutes, `checkTimers` throws while a timer's step is failing.
- `convex/letsBuildIt.test.ts`, `convex/writeGuard.test.ts`: the lifecycle, the watchdog, the bugs a hand-written version of this had, and the write guard.
- `convex/types.check.ts`: compile-time probes. Each `@ts-expect-error` must be an error.
