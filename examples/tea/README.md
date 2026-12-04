# Tea

The app the root README and the docs site teach with: a little tea shop with one table of orders. An **order** is paid for and waits to be made, steeps, goes on the counter, and is collected. Three timers keep it moving: nobody starts it within 2 minutes and it's refunded, it steeps for 3 minutes, and if nobody collects it within 15 minutes it has gone cold and is poured away. Each timer is a deadline in its state. It installs `@convex-dev/state-machines` the way any app would.

It shows:

- `after` timers: three deadlines in the order's states (`startBy`, `steepUntil`, `collectBy`), which the library sets on entering each state.
- Two roles, `customer` and `staff`.
- A guard with a reason: a fifth sugar is refused with "That's already four sugars."
- A stay-put transition: adding a sugar keeps the order waiting, in its place in the queue.
- Effects that return the state they enter.

## Running it

Run `npm install` at the repo root first: this folder's package resolves to the root's. Then, from here:

```bash
npm run dev        # an anonymous local backend on 3330/3331
npx convex run orders:place '{"customer":"Ava"}'           # prints the order's ID
npx convex run orders:addSugar '{"orderId":"<order>"}'
npx convex run orders:start '{"orderId":"<order>","madeBy":"Sam"}'
npx convex run orders:nextSteps '{"orderId":"<order>"}'    # what it can do now, and its timer
npm run diagrams   # rewrite docs/diagrams.md from the machine
```

Leave an order alone for 2 minutes and it's refunded, with no cron and nothing to cancel. The tests run from the repo root, with every other suite: `npm test`.

## Seeing it

The viewer (`viewer/`, at the repo root) draws the machine from the rules it runs, with the real orders on it. It reads through `convex/viewer.ts`, which answers nothing until this deployment's environment turns it on:

```bash
npx convex env set MACHINES_VIEWER 1        # the viewer's reads
npx convex env set MACHINES_VIEWER_SEND 1   # "try it": send events from the page, past the roles' checks. Dev only
npx convex run seed:reset && npx convex run seed:seed   # eleven orders, in every state
cd ../../viewer && npm install && npm run dev   # http://localhost:5191
```

## Files

- `convex/states.ts`, `convex/schema.ts`: the order's states as a union, and the `orders` table it's on. Each timer's deadline is a field in its state (`startBy`, `steepUntil`, `collectBy`), with an index the timers' loop reads.
- `convex/order.ts`: the machine, its rules then the code behind them, and the sugar limit and durations as constants.
- `convex/machines.ts`: the catalog, and in one line from `machines.defineFunctions()`, the delivery mutation, the timers' loop (`findDueTimers` and `deliverDueTimers`, which the component's loop calls), and the operator's `listFailingTimers`, `retryFailingTimers`, `wakeTimerLoop` and `pruneHistory`.
- `convex/functions.ts`: the guarded `mutation` and `internalMutation`, and the branded `internalQuery`, which the app's code imports.
- `convex/orders.ts`: the shop's functions: place, add a sugar, cancel, start, collect, and what an order can do next.
- `convex/viewer.ts`: the viewer's functions, behind `MACHINES_VIEWER` and `MACHINES_VIEWER_SEND`.
- `convex/seed.ts`: made-up orders in every state, and a reset. It writes the orders past a timer straight in, then calls `wakeTimerLoop`.
- `convex/demo.ts`, `convex/crons.ts`: the docs site's playground starts again from the seed every hour, only where `DEMO_RESET` is on. That's the only cron: the timers need none.
- `convex/playground.ts`: the docs site's playground buttons, public mutations that do nothing unless `DEMO_RESET` is on, each answering with a sentence: `place` (a made-up customer; a full shop, at `MACHINES_VIEWER_MAX_ROWS`, first loses its oldest finished order), `nextMove` (collects the order ready longest, else starts the one waiting longest, else places one), `skipWait` (brings the soonest deadline, or a given order's, to now and wakes the timers, so its timer fires within a second or two), `remove`, `clearFinished` and `startAgain` (reset, then the seed). Removing goes through `order.purge`.
- `convex/tea.test.ts`, `convex/viewer.test.ts`, `convex/playground.test.ts`: each timer at its deadline and not before, the guard, refusals, the seed, the viewer's functions, and the playground's buttons.
- `convex/types.check.ts`: compile-time probes. Each `@ts-expect-error` must be an error.
