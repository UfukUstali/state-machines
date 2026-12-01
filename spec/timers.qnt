// Deadline timers delivered by one Batch Worker loop: a model of the protocol, not the TypeScript.
//
// Each user mutation (with its ping), each migration and each loop run is ONE atomic step, as
// Convex mutations are serializable. The only non-atomic thing is the snapshot the loop's work
// query reads (`useStaleSnapshot: true` in batch-worker's loop.ts), modelled three ways:
//   fresh        the snapshot is the true rows at the loop step
//   stale        the snapshot is any rows state since the previous loop run's commit
//   staleConfirm stale, but the loop takes its sleep time from the confirming (real) read
//
// Time is in abstract ticks. RUN_THRESHOLD = 1 tick stands for Batch Worker's 1 s
// RUNNING_THRESHOLD_MS, HEARTBEAT for the library's 60 s. The scheduler is urgent: the clock
// can't pass a scheduled loop run without the run happening (no scheduler lag, no monitor).
module timers {
  const HEARTBEAT: int            // longest sleep, in ticks (library: 60 s)
  const STALE: bool               // the work query may read an old snapshot
  const SLEEP_FROM_CONFIRM: bool  // proposed Batch Worker change: sleep time from the confirming read
  const SNAP_FROM_SCHEDULE: bool  // stale snapshot is never older than the step that scheduled this run
  const MAX_TIME: int             // clock bound
  const SLACK: int                // the "small bound" in the timeliness properties
  const ROWS: Set[str]
  const TRACE: bool               // record lastAction (off for TLC: it only multiplies states)
  const OFFSETS: Set[int]         // how far ahead a library write can set a deadline (1..H-1 short, >= H long)
  const MIG_OFFSETS: Set[int]     // where a migration can put a deadline, relative to now (negative: past)
  const MAX_WRITES: int           // bound on deadline writes per row (keeps the state space finite for TLC)

  pure val RUN_THRESHOLD = 1      // sleeps at or below this keep status "running" (pings no-op)
  // Library backoff: 1 min, then 5 min (then 25 min...), in heartbeats.
  pure def backoff(attempts: int): int = if (attempts <= 1) HEARTBEAT else 5 * HEARTBEAT

  type Row = {
    inState: bool,   // in the timed state, with a deadline
    due: int,        // the deadline
    ver: int,        // ghost: bumped on every deadline write, to tell writes apart
    written: int,    // ghost: when this deadline was written
    viaLib: bool,    // ghost: written through the library (user step or a delivery's re-arm)
    short: bool,     // ghost: written through the library less than a heartbeat ahead
    attempted: bool, // ghost: this deadline has had a delivery attempt (ok or failed)
  }
  type Failure = { has: bool, dueAt: int, retryAt: int, attempts: int }

  pure val NO_ROW: Row = { inState: false, due: 0, ver: 0, written: 0, viaLib: false, short: false, attempted: false }
  pure val NO_FAILURE: Failure = { has: false, dueAt: 0, retryAt: 0, attempts: 0 }

  // ---- state
  var now: int
  var rows: str -> Row
  var buggy: str -> bool              // a delivery for this row throws, until fixed
  var failures: str -> Failure        // the component's failures table, one per row (one timer per row)
  var registered: bool                // the `workers` doc exists
  var registeredAt: int               // ghost: when it was first registered (-1: never)
  var status: str                     // "idle" | "running"
  var nextRun: int                    // when the loop run is scheduled (-1: none)
  var snaps: Set[str -> Row]          // states the work query's snapshot may be: since the last loop commit
  // ghosts for the properties and for readable traces
  var okVers: str -> Set[int]         // versions delivered successfully, per row
  var dupOk: bool                     // some version was delivered successfully twice
  var deliveredEarly: bool            // some delivery ran before its deadline (sticky)
  var deliveredStale: bool            // some delivery ran for a row that had left or moved its deadline (sticky)
  var lastAction: (str, str)    // (what happened, which row)

  // ---- the work query (timerWork), on some view of the rows
  pure def workOf(view: str -> Row, fails: str -> Failure, t: int): Set[str] =
    ROWS.filter(r => view.get(r).inState and view.get(r).due <= t and
      not(fails.get(r).has and fails.get(r).dueAt == view.get(r).due and fails.get(r).retryAt > t))
  // Failures whose row (in this view) no longer has that deadline: also "work", to clear them.
  pure def staleOf(view: str -> Row, fails: str -> Failure, items: Set[str]): Set[str] =
    ROWS.filter(r => fails.get(r).has and not(items.contains(r)) and
      not(view.get(r).inState and view.get(r).due == fails.get(r).dueAt))
  // With nothing due: sleep until the next deadline or retry, at most a heartbeat.
  pure def sleepOf(view: str -> Row, fails: str -> Failure, t: int): int =
    val dues = ROWS.filter(r => view.get(r).inState and view.get(r).due > t).map(r => view.get(r).due)
    val retries = ROWS.filter(r => fails.get(r).has and view.get(r).inState and view.get(r).due == fails.get(r).dueAt)
                      .map(r => fails.get(r).retryAt)
    dues.union(retries).fold(t + HEARTBEAT, (a, x) => if (x < a) x else a) - t

  // ---- ping, as kick.ts: first ping registers and runs now; "running" no-ops; "idle" wakes now.
  // (wake keeps a pending run only if it's due within max(debounce 0, threshold), i.e. now.)
  action ping = all {
    registered' = true,
    registeredAt' = if (registered) registeredAt else now,
    status' = "running",
    nextRun' = if (registered and status == "running") nextRun else now,
  }
  action noPing = all { registered' = registered, registeredAt' = registeredAt, status' = status, nextRun' = nextRun }
  // The library's wake: ping if the deadline is under a heartbeat away, else only if unregistered.
  action wake(due: int): bool = if (due - now < HEARTBEAT or not(registered)) ping else noPing

  action unchangedGhosts = all { okVers' = okVers, dupOk' = dupOk, deliveredEarly' = deliveredEarly, deliveredStale' = deliveredStale }

  // Whether this step's wake schedules a loop run (registers, or wakes an idle loop).
  def schedulesRun(due: int): bool =
    (due - now < HEARTBEAT or not(registered)) and not(registered and status == "running")
  // A step that writes rows: the snapshot may later be this state or any earlier since the loop's
  // commit. With SNAP_FROM_SCHEDULE, a step that schedules the run also bounds how old its snapshot is.
  action writeRows(newRows: str -> Row, schedules: bool): bool = all {
    rows' = newRows,
    snaps' = if (not(STALE) or (SNAP_FROM_SCHEDULE and schedules)) Set(newRows) else snaps.union(Set(newRows)),
  }

  def libRow(r: str, due: int): Row =
    { inState: true, due: due, ver: rows.get(r).ver + 1, written: now, viaLib: true,
      short: due - now < HEARTBEAT, attempted: false }

  // ---- user mutations (each with its ping, atomic)
  action enter(r: str, off: int): bool = all {
    not(rows.get(r).inState),
    rows.get(r).ver < MAX_WRITES,
    writeRows(rows.set(r, libRow(r, now + off)), schedulesRun(now + off)),
    wake(now + off),
    buggy' = buggy, failures' = failures, now' = now, unchangedGhosts,
    lastAction' = if (TRACE) ("enter", r) else ("", ""),
  }
  action move(r: str, off: int): bool = all {
    rows.get(r).inState,
    rows.get(r).due != now + off,   // same deadline: no change, no ping (setDeadlines)
    rows.get(r).ver < MAX_WRITES,
    writeRows(rows.set(r, libRow(r, now + off)), schedulesRun(now + off)),
    wake(now + off),
    buggy' = buggy, failures' = failures, now' = now, unchangedGhosts,
    lastAction' = if (TRACE) ("move", r) else ("", ""),
  }
  action leave(r: str): bool = all {
    rows.get(r).inState,
    writeRows(rows.set(r, { ...rows.get(r), inState: false }), false),
    noPing,
    buggy' = buggy, failures' = failures, now' = now, unchangedGhosts,
    lastAction' = if (TRACE) ("leave", r) else ("", ""),
  }
  // A migration writes a deadline with the raw db: past or future, no ping.
  action migrate(r: str, due: int): bool = all {
    rows.get(r).ver < MAX_WRITES,
    writeRows(rows.set(r, { inState: true, due: due, ver: rows.get(r).ver + 1, written: now,
                            viaLib: false, short: false, attempted: false }), false),
    noPing,
    buggy' = buggy, failures' = failures, now' = now, unchangedGhosts,
    lastAction' = if (TRACE) ("migrate", r) else ("", ""),
  }
  action setBuggy(r: str, b: bool): bool = all {
    buggy.get(r) != b,
    buggy' = buggy.set(r, b),
    rows' = rows, snaps' = snaps, failures' = failures, now' = now, noPing, unchangedGhosts,
    lastAction' = if (TRACE) (if (b) "break" else "fix", r) else ("", ""),
  }
  action tick = all {
    now < MAX_TIME,
    nextRun < 0 or now < nextRun,   // urgent scheduler: a due loop run happens before time moves on
    now' = now + 1,
    rows' = rows, snaps' = snaps, buggy' = buggy, failures' = failures, noPing, unchangedGhosts,
    lastAction' = if (TRACE) ("tick", "") else ("", ""),
  }

  // ---- one loop run (loop.ts with cooldownMs 0), atomic
  // outcome per row on a successful delivery: 0 = leaves the state, k > 0 = new deadline now + k
  action loopRun = {
    nondet snap = (if (STALE) snaps else Set(rows)).oneOf()
    nondet outcome = ROWS.setOfMaps(Set(0).union(OFFSETS)).oneOf()
    val items = workOf(snap, failures, now)
    val stl = staleOf(snap, failures, items)
    val hasWork = items.union(stl) != Set()
    // delivery against the real rows (deliver / fire in machine.ts)
    val matches = ROWS.filter(r => rows.get(r).inState and rows.get(r).due == snap.get(r).due)
    val tried = items.intersect(matches)
    val failed = tried.filter(r => buggy.get(r))
    val ok = tried.exclude(failed)
    val newRows = ROWS.mapBy(r =>
      if (ok.contains(r))
        (if (outcome.get(r) == 0 or rows.get(r).ver >= MAX_WRITES) { ...rows.get(r), inState: false }
         else { inState: true, due: now + outcome.get(r), ver: rows.get(r).ver + 1, written: now,
                viaLib: true, short: outcome.get(r) < HEARTBEAT, attempted: false })
      else if (failed.contains(r)) { ...rows.get(r), attempted: true }
      else rows.get(r))
    val newFailures = ROWS.mapBy(r =>
      if (failed.contains(r))
        (val attempts = failures.get(r).attempts + 1
         { has: true, dueAt: snap.get(r).due, retryAt: now + backoff(attempts), attempts: attempts })
      // success, a skipped item that was failing (`failed` flag), or a stale failure: resolved
      else if (ok.contains(r) or items.contains(r) or stl.contains(r)) NO_FAILURE
      else failures.get(r))
    // no work: confirm with a real read, then sleep for the snapshot's (or the real read's) timeout
    val realItems = workOf(rows, failures, now)
    val realWork = realItems.union(staleOf(rows, failures, realItems)) != Set()
    val sleep = sleepOf(if (SLEEP_FROM_CONFIRM) rows else snap, failures, now)
    all {
      registered,
      nextRun == now,
      if (hasWork) all {
        rows' = newRows,
        failures' = newFailures,
        snaps' = Set(newRows),
        status' = "running",
        nextRun' = now,
        okVers' = ROWS.mapBy(r => if (ok.contains(r)) okVers.get(r).union(Set(rows.get(r).ver)) else okVers.get(r)),
        dupOk' = (dupOk or ok.exists(r => okVers.get(r).contains(rows.get(r).ver))),
        deliveredEarly' = (deliveredEarly or tried.exists(r => now < snap.get(r).due)),
        deliveredStale' = (deliveredStale or tried.exists(r => not(rows.get(r).inState and rows.get(r).due == snap.get(r).due))),
        lastAction' = if (TRACE) ("loop: deliver", "") else ("", ""),
      } else if (realWork) all {
        rows' = rows, failures' = failures, snaps' = Set(rows),
        status' = "running", nextRun' = now,
        unchangedGhosts,
        lastAction' = if (TRACE) ("loop: snapshot empty, confirm found work", "") else ("", ""),
      } else all {
        rows' = rows, failures' = failures, snaps' = Set(rows),
        status' = if (sleep <= RUN_THRESHOLD) "running" else "idle",
        nextRun' = now + sleep,
        unchangedGhosts,
        lastAction' = if (TRACE) ("loop: sleep", "") else ("", ""),
      },
      registered' = registered,
      registeredAt' = registeredAt,
      buggy' = buggy,
      now' = now,
    }
  }

  action init = all {
    now' = 0,
    rows' = ROWS.mapBy(_ => NO_ROW),
    buggy' = ROWS.mapBy(_ => false),
    failures' = ROWS.mapBy(_ => NO_FAILURE),
    registered' = false,
    registeredAt' = -1,
    status' = "idle",
    nextRun' = -1,
    snaps' = Set(ROWS.mapBy(_ => NO_ROW)),
    okVers' = ROWS.mapBy(_ => Set()),
    dupOk' = false,
    deliveredEarly' = false,
    deliveredStale' = false,
    lastAction' = if (TRACE) ("init", "") else ("", ""),
  }

  action step = {
    nondet r = ROWS.oneOf()
    nondet off = OFFSETS.oneOf()
    nondet mrel = MIG_OFFSETS.oneOf()
    any {
      enter(r, off),
      move(r, off),
      leave(r),
      all { now + mrel >= 0, migrate(r, now + mrel) },
      setBuggy(r, true),
      setBuggy(r, false),
      loopRun,
      tick,
    }
  }

  // ---- properties
  // 1. Nothing is delivered before its deadline.
  val p1_notEarly = not(deliveredEarly)
  // 2. Nothing is delivered for a row that left the state or whose deadline moved.
  val p2_notStale = not(deliveredStale)
  // 3. A given deadline (write) on a row is delivered successfully at most once.
  val p3_atMostOnce = not(dupOk)
  // 4. Once registered, the worker always has a run scheduled.
  val p4_alwaysScheduled = registered implies nextRun >= 0

  def failingOn(r: str): bool =
    failures.get(r).has and rows.get(r).inState and failures.get(r).dueAt == rows.get(r).due
  def pending(r: str): bool = rows.get(r).inState and not(rows.get(r).attempted)

  // 5. A short deadline written through the library gets its delivery by deadline + SLACK.
  val p5_shortOnTime = ROWS.forall(r =>
    (pending(r) and rows.get(r).viaLib and rows.get(r).short) implies now <= rows.get(r).due + SLACK)
  // 6. Any deadline, however written, gets its delivery within a heartbeat + SLACK of when it was
  //    both due and written (a migration can write one already in the past), unless the row is failing.
  def bound6(r: str): int =
    (if (rows.get(r).due > rows.get(r).written) rows.get(r).due else rows.get(r).written) + HEARTBEAT + SLACK
  val p6_anyWithinHeartbeat = ROWS.forall(r => (pending(r) and not(failingOn(r))) implies now <= bound6(r))
  // 6b. The same, counting from when the worker was first registered too (a migration before any
  //     library step has pinged has no loop to deliver it).
  def bound6b(r: str): int =
    (if (registeredAt > bound6(r) - HEARTBEAT - SLACK) registeredAt + HEARTBEAT + SLACK else bound6(r))
  val p6b_withinHeartbeatOnceRegistered = ROWS.forall(r =>
    (registered and pending(r) and not(failingOn(r))) implies now <= bound6b(r))
  // 7. While a row is failing, every other row still meets the bounds of 5 and 6.
  val p7_failingDoesntDelay = ROWS.forall(f => failingOn(f) implies ROWS.forall(r =>
    (r != f and pending(r) and not(failingOn(r))) implies
      (now <= bound6b(r) and ((rows.get(r).viaLib and rows.get(r).short) implies now <= rows.get(r).due + SLACK))))
  // 7, heartbeat half only: while a row is failing, every other row still meets 6b's bound.
  //    (Its short-timer half is property 5 restricted, so it fails wherever 5 fails.)
  val p7hb_failingDoesntDelayHeartbeat = ROWS.forall(f => failingOn(f) implies ROWS.forall(r =>
    (r != f and pending(r) and not(failingOn(r))) implies now <= bound6b(r)))
  // Extra: a failing row is retried by its retry time + SLACK.
  val p8_retryOnTime = ROWS.forall(r => failingOn(r) implies now <= failures.get(r).retryAt + SLACK)

  val allSafety = p1_notEarly and p2_notStale and p3_atMostOnce and p4_alwaysScheduled
  val allButP5 = allSafety and p6b_withinHeartbeatOnceRegistered and p7hb_failingDoesntDelayHeartbeat and p8_retryOnTime
  val allProps = allButP5 and p5_shortOnTime and p7_failingDoesntDelay

  // Witnesses: each SHOULD be violated, showing the scenario is reachable (properties not vacuous).
  val w_noOkDelivery = ROWS.forall(r => okVers.get(r) == Set())
  val w_noFailureWhileOtherPending = not(ROWS.exists(f => failingOn(f) and ROWS.exists(r => r != f and pending(r))))
  val w_noPastMigrationPending = not(ROWS.exists(r => pending(r) and not(rows.get(r).viaLib) and rows.get(r).due < rows.get(r).written))
  val w_noShortPendingWhileIdle = not(status == "idle" and ROWS.exists(r => pending(r) and rows.get(r).short and rows.get(r).viaLib))
  val w_noIdleSleep = not(status == "idle" and nextRun > now)
}

module fresh {
  import timers(HEARTBEAT = 3, STALE = false, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = false, MAX_TIME = 8, SLACK = 1, ROWS = Set("a", "b"), TRACE = true, OFFSETS = 1.to(4), MIG_OFFSETS = (-2).to(4), MAX_WRITES = 100).*
}
module stale {
  import timers(HEARTBEAT = 3, STALE = true, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = false, MAX_TIME = 8, SLACK = 1, ROWS = Set("a", "b"), TRACE = true, OFFSETS = 1.to(4), MIG_OFFSETS = (-2).to(4), MAX_WRITES = 100).*
}
module staleConfirm {
  import timers(HEARTBEAT = 3, STALE = true, SLEEP_FROM_CONFIRM = true, SNAP_FROM_SCHEDULE = false, MAX_TIME = 8, SLACK = 1, ROWS = Set("a", "b"), TRACE = true, OFFSETS = 1.to(4), MIG_OFFSETS = (-2).to(4), MAX_WRITES = 100).*
}
module freshConfirm {
  import timers(HEARTBEAT = 3, STALE = false, SLEEP_FROM_CONFIRM = true, SNAP_FROM_SCHEDULE = false, MAX_TIME = 8, SLACK = 1, ROWS = Set("a", "b"), TRACE = true, OFFSETS = 1.to(4), MIG_OFFSETS = (-2).to(4), MAX_WRITES = 100).*
}
module staleSinceSchedule {
  import timers(HEARTBEAT = 3, STALE = true, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = true, MAX_TIME = 8, SLACK = 1, ROWS = Set("a", "b"), TRACE = true, OFFSETS = 1.to(4), MIG_OFFSETS = (-2).to(4), MAX_WRITES = 100).*
}
// Small finite instances for exhaustive TLC runs: each row's deadline written at most twice.
module freshSmall {
  import timers(HEARTBEAT = 3, STALE = false, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = false, MAX_TIME = 5, SLACK = 1, ROWS = Set("a", "b"), TRACE = false, OFFSETS = Set(1, 3), MIG_OFFSETS = Set(-1, 1, 3), MAX_WRITES = 2).*
}
module staleSmall {
  import timers(HEARTBEAT = 3, STALE = true, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = false, MAX_TIME = 5, SLACK = 1, ROWS = Set("a", "b"), TRACE = false, OFFSETS = Set(1, 3), MIG_OFFSETS = Set(-1, 1, 3), MAX_WRITES = 2).*
}
module staleConfirmSmall {
  import timers(HEARTBEAT = 3, STALE = true, SLEEP_FROM_CONFIRM = true, SNAP_FROM_SCHEDULE = false, MAX_TIME = 5, SLACK = 1, ROWS = Set("a", "b"), TRACE = false, OFFSETS = Set(1, 3), MIG_OFFSETS = Set(-1, 1, 3), MAX_WRITES = 2).*
}
module staleSinceScheduleSmall {
  import timers(HEARTBEAT = 3, STALE = true, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = true, MAX_TIME = 5, SLACK = 1, ROWS = Set("a", "b"), TRACE = false, OFFSETS = Set(1, 3), MIG_OFFSETS = Set(-1, 1, 3), MAX_WRITES = 2).*
}
// A longer heartbeat (5 ticks) and three rows, for simulation.
module freshH5 {
  import timers(HEARTBEAT = 5, STALE = false, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = false, MAX_TIME = 14, SLACK = 1, ROWS = Set("a", "b", "c"), TRACE = true, OFFSETS = 1.to(6), MIG_OFFSETS = (-2).to(6), MAX_WRITES = 100).*
}
module staleH5 {
  import timers(HEARTBEAT = 5, STALE = true, SLEEP_FROM_CONFIRM = false, SNAP_FROM_SCHEDULE = false, MAX_TIME = 14, SLACK = 1, ROWS = Set("a", "b", "c"), TRACE = true, OFFSETS = 1.to(6), MIG_OFFSETS = (-2).to(6), MAX_WRITES = 100).*
}
module staleConfirmH5 {
  import timers(HEARTBEAT = 5, STALE = true, SLEEP_FROM_CONFIRM = true, SNAP_FROM_SCHEDULE = false, MAX_TIME = 14, SLACK = 1, ROWS = Set("a", "b", "c"), TRACE = true, OFFSETS = 1.to(6), MIG_OFFSETS = (-2).to(6), MAX_WRITES = 100).*
}
