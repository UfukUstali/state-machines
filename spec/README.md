# Deadline timers: a Quint model

`timers.qnt` models the deadline-timer protocol (a deadline field on a row, one Batch Worker loop that
delivers due rows) as `src/client/machine.ts` has it ("Deadline timers", `wake`, `fire`, `timerWork`,
`timerRun`), on Batch Worker 0.3.7's `loop.ts` and `kick.ts`.
It checks the design, not the TypeScript.

## What's in it

- 2 rows (3 in the `*H5` modules), one timer each. A row is in the timed state with a deadline, or out.
- A clock in ticks. 1 tick = Batch Worker's `RUNNING_THRESHOLD_MS` (1 s); `HEARTBEAT` = 3 ticks (5 in `*H5`).
  The scheduler is urgent: the clock can't pass a scheduled loop run without the run happening.
- The worker: registered or not, `idle`/`running`, `nextRun` (the scheduled loop run).
- Failure records (one per row) with `dueAt`, `retryAt`, `attempts`, backoff 1 heartbeat then 5.
- `buggy` per row: its delivery throws until a `fix`.
- `snaps`: the states the loop's snapshot read may return.

Each step is one atomic transaction (Convex mutations are serializable):
`enter` / `move` (library write + `wake`: ping if under a heartbeat away, else only if unregistered),
`leave`, `migrate` (raw write, past or future, no ping), `break` / `fix`, `tick`, and `loopRun`
(work query on the snapshot; deliver each item against the real rows, skipping moved or left rows,
recording a failure for a buggy row, otherwise the row leaves or sets a later deadline, then run again at
once; or, with nothing due, confirm with a real read and sleep for the timeout the snapshot gave, at most
a heartbeat, going `idle` if longer than the threshold). `ping` is `kick.ts`'s: register and run now;
no-op while `running`; wake now while `idle`.

Variants (modules at the bottom of `timers.qnt`):

| Module | Snapshot | Sleep time from |
|---|---|---|
| `fresh` | true rows at the loop step | snapshot (= real) |
| `stale` | any state since the previous loop run's commit | snapshot |
| `staleConfirm` | as `stale` | the confirming (real) read: the proposed Batch Worker change |
| `staleSinceSchedule` | as `stale`, but never older than the step whose ping scheduled this run | snapshot |
| `*Small` | same four, smaller (offsets {1,3}, migration offsets {-1,1,3}, clock 0..5, 2 writes per row) for TLC | |
| `*H5` | heartbeat 5, 3 rows, clock 0..14, for simulation | |

## Properties

| Name | Meaning |
|---|---|
| `p1_notEarly` | nothing delivered before its deadline |
| `p2_notStale` | nothing delivered for a row that left or whose deadline moved |
| `p3_atMostOnce` | a given deadline write delivered successfully at most once |
| `p4_alwaysScheduled` | registered implies a run is scheduled |
| `p5_shortOnTime` | a library-written deadline under a heartbeat away is attempted by deadline + 1 tick |
| `p6_anyWithinHeartbeat` | any deadline is attempted by max(deadline, written) + heartbeat + 1, unless failing |
| `p6b_withinHeartbeatOnceRegistered` | 6, counted from registration too, and only once registered |
| `p7_failingDoesntDelay` | while a row is failing, every other row meets 5's and 6b's bounds |
| `p7hb_failingDoesntDelayHeartbeat` | 7's heartbeat half only |
| `p8_retryOnTime` | extra: a failing row is retried by its retry time + 1 |
| `allProps`, `allButP5` | conjunctions |
| `w_*` | witnesses, expected to be violated, showing the scenarios are reachable |

"Attempted" means the loop ran the row's delivery (it may then fail and be recorded).

## How to run

Every run below is one at a time, at background priority, bounded in time. `run-checks.sh` wraps them and
writes `logs/` (not kept in git). The simulations take seconds. The `verify` runs are heavy: TLC holds three
or four cores and an 8 GB heap for as long as it's given, so run those on a machine nobody is using. `python3 -I trace.py logs/<file>.itf.json` prints a trace one line per step.

```sh
cd spec
Q="npx -y @informalsystems/quint@0.35.0"
taskpolicy -b $Q typecheck timers.qnt
# exhaustive bounded model checking (Apalache 0.62+ needs Java 21, so pin 0.61.0 for Java 17)
taskpolicy -b timeout 590 $Q verify timers.qnt --apalache-version=0.61.0 --main=stale --invariant=p5_shortOnTime --max-steps=6
taskpolicy -b timeout 590 $Q verify timers.qnt --apalache-version=0.61.0 --main=fresh --invariant=allProps --max-steps=8
# exhaustive breadth-first state search with TLC (stops at the time limit; logs show the depth reached)
taskpolicy -b timeout 590 $Q verify timers.qnt --backend=tlc --apalache-version=0.61.0 --main=freshSmall --invariant=allProps
# random simulation
taskpolicy -b timeout 590 $Q run timers.qnt --main=stale --invariant=allButP5 --max-samples=50000 --max-steps=40 --seed=7
# or: ./run-checks.sh "apa stale p5_shortOnTime 6" "tlc staleSmall p5_shortOnTime 300" "sim stale allButP5 50000 40"
```

## Results

Raw output in `logs/`. "Apalache to N steps" = every behaviour of up to N steps checked (bounded model
checking). "TLC to depth N" = every state reachable in N steps or fewer checked, breadth first, on the
`*Small` instance, before the time limit. "Sim" = no violation found in that many random runs, not a proof.

| Property | fresh | stale | staleConfirm |
|---|---|---|---|
| 1-4 safety | holds: Apalache 8 steps, TLC depth 16, sim | holds: Apalache 6, TLC 10, sim | holds: Apalache 6, TLC 9, sim |
| 5 short on time | holds: same | **fails** (6 steps, shortest) | holds: Apalache 6, TLC 9, sim |
| 6 as written | **fails** (migration before the worker exists) | fails, same | fails, same |
| 6b once registered | holds: Apalache 8, TLC 16, sim | holds: Apalache 6, TLC 10, sim | holds: Apalache 6, TLC 9, sim |
| 7 full | holds: same as 5 | **fails** (same race as 5) | holds: Apalache 6, TLC 9, sim |
| 7 heartbeat half | holds | holds: Apalache 6, TLC 10, sim | holds |
| 8 retry on time | holds | holds | holds |

`staleSinceSchedule`: 5 still fails (7 steps, shortest), the rest holds in simulation.

## What the model leaves out or simplifies

- The monitor, scheduler lag, a loop run that throws, `stop`/`start`/`kick`: the scheduler is urgent and
  delivery never throws out of the batch.
- Batch size (25), the 50-failure cap per timer, `retryTimers`, scan order and starvation, links and history.
- OCC retries: each mutation is one atomic step in some serial order, which is what a retry produces; the
  mechanism (which transaction retries, how many times) isn't modelled.
- Cooldown: with `cooldownMs: 0` the cooldown branch in `loop.ts` is never taken (`lastWorkTs` is never later
  than the run's own scheduled time), so it's left out.
- `wake` keeping a pending run only if it is due within `max(debounceMs, 1 s)`: with debounce 0 and 1-tick
  resolution this is "run now".
- One timer per row; the failure key is per row. `STILL_DUE` and a refused guard count as a throwing delivery.
- The success outcome is a free choice: leave, or a new deadline 1..H+1 ticks ahead.
- Time is coarse: 1 tick = 1 s, the heartbeat is 3 or 5 ticks (60 in the library).
- `stale` lets the snapshot be any state since the previous loop commit, including before the ping that
  scheduled the current run; `staleSinceSchedule` forbids that.
