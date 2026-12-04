# Coordination

A Convex app with five state machines built on `@convex-dev/state-machines`, installed as any app would. Each scenario coordinates more than one row: a waitlist that offers freed places, a match and its players, a post and its revisions, a user whose suspension remembers where it was, and deliveries passed between drivers. They share one schema and one catalog, and the tests run them on convex-test's fake clock and real scheduler, the timers' loop in the component's Batch Worker included.

## Running it

Run `npm install` at the repo root first: this folder's package resolves to the root's. The tests run from the root, with every other suite (`npm test`). From here:

```bash
npm run typecheck      # convex/ and scripts/
npm run diagrams       # rewrite docs/diagrams.md from the catalog
npm run check:probes   # slower: each @ts-expect-error in convex/scenarios.check.ts must fail on its own
npm run codegen        # deploy once to an anonymous local backend (ports 3260/3261) and regenerate convex/_generated
npm run dev            # the same, watching
```

[docs/diagrams.md](docs/diagrams.md) has a Mermaid diagram per machine, and for the two parent and child scenarios, the links between them.

Shared files:

- `convex/schema.ts`: every scenario's tables. A timer is due at a deadline field in its state, with an index on the state's kind and that field for the timers' loop (`by_state_holdUntil`, `by_onboardingState_expiresAt`).
- `convex/convex.config.ts`: installs the package's `stateMachines` component, which keeps every machine's history and failing timers, and runs the timers' loop on its own Batch Worker.
- `convex/machines.ts`: the catalog, and in one line from `machines.defineFunctions()`, the internal `deliverEvent` mutation, the timers' loop (`findDueTimers`, `deliverDueTimers`), and the operator's `listFailingTimers`, `retryFailingTimers`, `wakeTimerLoop` and `pruneHistory`.
- `convex/functions.ts`: the guarded `mutation` and `internalMutation` builders, which refuse a direct write to a machine's state, and the branded `internalQuery`.
- `convex/scenarios.check.ts`: compile-time probes. `convex/writes.fixture.ts`: the same mistakes at runtime, with casts.
- `convex/library-rules.test.ts`: the library's timer and definition rules, on a schema of their own.
- `capture.setup.ts`: lets a test replace one of a machine's callbacks to inject a fault.

## 1. Booking

A customer books a place in a time slot. REQUEST is the start event, and its guarded list picks `held` if a place is free and nobody's waiting, or `waitlisted`. A hold lasts 10 minutes until PAY, then `confirmed`, `checked_in` and `completed`, or `no_show`, or `cancelled`. Cancelling a place, or a hold or offer running out, sends OFFER to the first booking in line, which then has 15 minutes to pay.

It shows:

- A guarded start.
- `after` timers. The library sets `holdUntil` and `offerUntil`, so no effect writes them.
- Guards over a count of other rows. Capacity is safe because Convex mutations are serializable.
- `customer` and `desk` roles.
- A server event: PAY, from the payment webhook's internal mutation.
- A link from one booking to another with `onRefused: "ignore"`, so a refused offer doesn't undo the cancel.

The library has no compare-and-send, so the app checks for a stale screen itself: `send` takes an optional `expectedState` and returns `stale` if the row has moved on. A refused offer is recorded in history but nothing retries it. A bug in the receiving booking's step fails the sender's: the cancel throws, or the hold's timer step fails, and is retried after a backoff, or by an operator's `retryFailingTimers`, until it gets through. NO_SHOW's guard reads the clock, which a query's `inspect` doesn't re-run for.

Files, in `convex/booking/`:

- `states.ts`: the booking's states.
- `booking.ts`: the machine, its rules then the code behind them.
- `functions.ts`: the endpoints, for the customer and the front desk.
- `booking.test.ts`: the tests.

## 2. Lobby and match

A match (the parent) and its players (child rows with a machine of their own). The match goes `empty`, `waiting` with a host, `countdown` for 10 seconds once everyone's ready and the host starts it, `in_progress`, then `finished` or `abandoned`. A player goes `joined`, `ready`, `playing`, then `won` or `left`.

It shows:

- `creates`: the match's JOIN step creates the player with its SEAT start event, and returns the new ID.
- An `after` timer: GO, at `startsAt`.
- A `host` role.
- Stay-put transitions.
- Links both ways: GO sends MATCH_STARTED to every ready player (ignore), the finishing step sends WON to the winner its state names (rollback), and LEAVE sends PLAYER_LEFT to the match.

A start transition can't create rows, so `createMatch` creates the empty match and then sends the host's JOIN, in one mutation. LEAVE picks its link policy with a `matchActive` guard: rollback while the match is active, so the leave and the winner always agree, and ignore once it's finished or gone, so a player can always leave. The host role re-reads the match by ID to see the current host.

Files, in `convex/lobby/`:

- `states.ts`: the match's and the players' states.
- `match.ts`: the `match` machine, the parent, its rules then the code behind them.
- `player.ts`: the `player` machine, the child, its rules then the code behind them.
- `functions.ts`: the endpoints.
- `lobby.test.ts`: the tests.

## 3. Content publishing

A post (the parent) and its revisions. The post is `draft`, `published` with its live revision, `unpublished` or `archived`. A revision goes `draft`, `in_review`, then `published` straight away or `scheduled` days ahead, and later `superseded`. Its author can discard a draft, and archiving the post discards any revision not yet live.

It shows:

- An `at` timer: PUBLISH_DUE at `publishAt`, so rescheduling moves it and leaving `scheduled` stops it.
- `creates`: only the post's EDIT opens a revision, past its `noOpenRevision` guard.
- Rollback links: publishing tells the post, which supersedes the old revision, in one transaction.
- Ignore links: archiving withdraws open revisions.
- `history: false` on the post, so it records nothing, not even its purge.
- An internal `purge`.
- `pruneHistory`.
- Failing timers that `listFailingTimers` lists and `retryFailingTimers` tries again.

A timer's link must use ignore, and a forced purge doesn't cascade to children, so a scheduled revision checks its post with a `postOpen` guard and discards itself if the post is gone. The post finds the publishing revision from `from.id`, a plain string it has to normalize. Revision content is app data: only the edit endpoint stops changes after publishing, not the machine.

Files, in `convex/publishing/`:

- `states.ts`: the post's and the revisions' states.
- `post.ts`: the `post` machine, the parent, its rules then the code behind them.
- `revision.ts`: the `revision` machine, the child, its rules then the code behind them.
- `functions.ts`: the endpoints.
- `publishing.test.ts`: the tests.

## 4. Onboarding and KYC

A user verifies their email with a 15-minute link, resent up to three times, then their identity with an outside provider whose webhook approves or declines. A rejection can be appealed once. An admin can suspend from any state, and LIFT returns to the state it interrupted.

It shows:

- `user` and `admin` roles, checked before any guard.
- Server events that only an internal mutation can send, so a user can't approve themselves.
- An `at` timer on the link's `expiresAt`.
- A history state kept as data.

The library has no history states, so `suspended` stores the interrupted state in `resume`. Every state spreads the same SUSPEND transition, LIFT has seven guarded branches (a `was_*` guard each) sharing one `resume` effect, and a provider result that lands while suspended updates `resume`. A second index finds a suspended user's inquiry inside `resume`. The provider retries its webhook, so the app keeps its event IDs in `identityEvents` and drops redeliveries.

`kyc/parallel.ts` does the same with two machines on one row: `onboarding` on `members.onboardingState` and `access` on `members.accessState`, both born by SIGN_UP. Suspending never moves onboarding, lifting is one step, and the link's timer keeps running while suspended. The cost is an `active` guard on each of the four user transitions, and nothing checks that a new user step has one. It leaves out appeals.

Files, in `convex/kyc/`:

- `states.ts`: the user's onboarding states.
- `kyc.ts`: the `kyc` machine, its rules then the code behind them.
- `parallel.ts`: the same with two machines on one row, `onboarding` and `access`.
- `functions.ts`: the endpoints, and the provider's webhook.
- `kyc.test.ts`, `parallel.test.ts`: the tests.

## 5. Delivery dispatch

A delivery is offered to one free driver at a time, for 30 seconds. A decline or no answer offers it to the next driver who hasn't passed, or leaves it `ready_for_pickup`. Then `assigned`, `picked_up` and `delivered`, or `failed_delivery` and `returned`.

It shows:

- An `at` timer that each new offer moves. A stay-put step wouldn't restart an `after` timer.
- One guarded list for both DECLINE and NO_ANSWER.
- A `driver` role.
- Server events to create and offer.
- A DRIVER_FREE link (ignore) that offers the freed driver the oldest waiting delivery they haven't passed on.

Driver availability is plain app data that effects set. The driver's position lives in `driverLocations`, so pings every few seconds never touch the delivery row or its readers. The driver role re-reads the delivery by ID to find its current driver, and the app checks for a stale screen itself, as in booking. An event has one sender, so the server's OFFER and a delivery's DRIVER_FREE are separate events for the same step. Drivers aren't a machine, so `addDriver` offers a new driver what's waiting. Once every free driver has passed on an order, it waits: there's no second round. A bug in offering the next order fails the DELIVER that freed the driver.

Files, in `convex/dispatch/`:

- `states.ts`: the delivery's states.
- `delivery.ts`: the machine, its rules then the code behind them.
- `functions.ts`: the endpoints, for the server and the drivers.
- `dispatch.test.ts`: the tests.
