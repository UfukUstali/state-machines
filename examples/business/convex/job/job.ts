import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import { signedInAs } from "../lib/auth";
import schema from "../schema";

// An AI generation job, on `jobs.state`. Its user enqueues and cancels it
// (the `owner` role). Workers outside Convex claim queued jobs (START), send
// heartbeats while they run, and report how it went: all server events, sent
// with send from the internal endpoints. A user has many jobs, and at
// most 3 running at once: a guard that counts the user's other running rows,
// in the same transaction as the step, so two claims at once can't both take
// the third slot.
//
// A heartbeat stays put and moves `deadline` on; the STALLED timer is at that
// field, so it moves too. When it fires, it chooses like any event: retry
// while there are retries left, or give up. The backoff's due time is
// `retryAt`, in the state's data.

export const MAX_RUNNING = 3;
export const HEARTBEAT_TIMEOUT_MS = 30_000;
/** Before runs 2, 3 and 4. A fourth failure is final. */
export const BACKOFF_MS = [1_000, 4_000, 16_000];
const MAX_RUNS = BACKOFF_MS.length + 1;
const STALLED = "The worker stopped sending heartbeats.";

// Queued, running and retrying jobs can be cancelled.
const cancellable = { CANCEL: { to: "cancelled", effect: "cancel", description: "The user cancels the job before it finishes; it won't run again." } } as const;

export const job = defineMachine(
  schema,
  {
    name: "job",
    table: "jobs",
    description: "A user's AI generation job, run by outside workers: queued, claimed by a worker, retried with a growing wait if it fails or goes quiet, and given up after four runs.",
    // No job-history reader, and a row per heartbeat: record nothing. A
    // refused timer goes to the logs instead.
    history: false,
    callers: { owner: "Only the job's owner can do that." },
    events: {
      owner: { ENQUEUE: {}, CANCEL: {} },
      // From workers. Every report names its run, so a worker that lost the
      // job can't move the next run.
      server: {
        START: { workerId: v.string() },
        HEARTBEAT: { attempt: v.number() },
        SUCCEEDED: { attempt: v.number(), output: v.string() },
        FAILED: { attempt: v.number(), error: v.string() },
      },
    },
    guards: {
      underLimit: `${MAX_RUNNING} of this user's jobs are already running.`,
      currentRun: "That report is from an earlier run of this job.",
      retriesLeft: "No retries left.",
    },

    states: {
      start: { on: { ENQUEUE: { to: "queued", effect: "enqueue", description: "The user asks for a generation; the job joins the queue for its first run." } } },
      queued: {
        description: "The job is waiting for a worker to pick it up; a user can have at most 3 jobs running at once.",
        on: { START: { to: "running", guard: "underLimit", effect: "claim", description: "A worker claims the job, allowed only while fewer than 3 of the user's jobs are running." }, ...cancellable },
      },
      running: {
        description: "A worker is running the job and must check in at least every 30 seconds to show it is still alive.",
        timers: { STALLED: { at: "deadline", description: "30 seconds have passed without a heartbeat from the worker." } },
        on: {
          // Stays running, with a later deadline: the timer moves with it.
          HEARTBEAT: { guard: "currentRun", effect: "beat", description: "The worker checks in to say it is still working, which gives it another 30 seconds." },
          SUCCEEDED: { to: "succeeded", guard: "currentRun", effect: "succeed", description: "The worker reports the job finished, with its output." },
          FAILED: [
            { to: "retrying", guard: ["currentRun", "retriesLeft"], effect: "backOff", description: "The worker reports an error and the job has runs left, so it will be retried after a short wait." },
            { to: "failed", guard: "currentRun", effect: "giveUp", description: "The worker reports an error on the fourth and last run, so the job gives up." },
          ],
          STALLED: [
            { to: "retrying", guard: "retriesLeft", effect: "backOff", description: "The worker went quiet, so the job is treated as failed and retried after a short wait." },
            { to: "failed", effect: "giveUp", description: "The worker went quiet on the fourth and last run, so the job gives up." },
          ],
          ...cancellable,
        },
      },
      retrying: {
        description: "The last run failed or went quiet; the job waits before its next run, 1, 4, then 16 seconds.",
        timers: { RETRY_DUE: { at: "retryAt", description: "The wait before the next run is over." } },
        on: { RETRY_DUE: { to: "queued", effect: "requeue", description: "The wait is over, so the job goes back in the queue for its next run." }, ...cancellable },
      },
      succeeded: { description: "The job finished and its output is ready." },
      failed: { description: "Every run failed or went quiet, four in all, so the job has given up." },
      cancelled: { description: "The user cancelled the job." },
    },
  },
  {
    callers: { owner: signedInAs("userId") },
    guards: {
      underLimit: async (ctx, { row }) => {
        const running = await ctx.db
          .query("jobs")
          .withIndex("by_user_state", (q) => q.eq("userId", row.userId).eq("state.kind", "running"))
          .take(MAX_RUNNING);
        return running.length < MAX_RUNNING;
      },
      currentRun: (_ctx, { state, event }) => event.attempt === state.attempt,
      retriesLeft: (_ctx, { state }) => state.attempt < MAX_RUNS,
    },
    effects: {
      enqueue: async () => ({ kind: "queued", attempt: 1 }),
      claim: async (_ctx, { state, event }) => ({
        kind: "running",
        attempt: state.attempt,
        workerId: event.workerId,
        startedAt: Date.now(),
        deadline: Date.now() + HEARTBEAT_TIMEOUT_MS,
      }),
      // Staying put: the whole state, with the new deadline.
      beat: async (_ctx, { state }) => ({ ...state, deadline: Date.now() + HEARTBEAT_TIMEOUT_MS }),
      succeed: async (_ctx, { state, event }) => ({
        kind: "succeeded",
        attempt: state.attempt,
        output: event.output,
        finishedAt: Date.now(),
      }),
      backOff: async (_ctx, { state, event }) => ({
        kind: "retrying",
        attempt: state.attempt + 1,
        lastError: event.type === "FAILED" ? event.error : STALLED,
        retryAt: Date.now() + BACKOFF_MS[state.attempt - 1],
      }),
      giveUp: async (_ctx, { state, event }) => ({
        kind: "failed",
        attempts: state.attempt,
        error: event.type === "FAILED" ? event.error : STALLED,
        failedAt: Date.now(),
      }),
      requeue: async (_ctx, { state }) => ({ kind: "queued", attempt: state.attempt }),
      cancel: async () => ({ kind: "cancelled", cancelledAt: Date.now() }),
    },
  },
);
