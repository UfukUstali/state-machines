import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./functions";
import { BUILD_TIMEOUT_MS, MODELS, type Model } from "./lib/letsBuildIt";
import { defineMachine } from "@convex-dev/state-machines";
import schema from "./schema";

// One version's build: Let's Build It's watchdog lives here, per build, as
// it does in the real app. A project's BUILD, RETRY or EDIT creates one,
// building. It may try fallback models, and ends once: ready, failed, timed
// out or cancelled. The three natural ends tell the project; a cancel came
// from the project, so it tells it nothing back.
//
// A version ending is its own fact: the refund has happened. So its links
// ignore whatever the project does with the news (it refuses a stray
// version, or it has moved on) and history records it, rather than undo the
// ending.
//
// The states and their data are `versions.state` (convex/states.ts). These
// are the rules, then the code behind each name in them.

export const version = defineMachine(
  schema,
  {
    name: "version",
    table: "versions",
    description: "One attempt to build a kid's game from their prompt: it tries the models in turn, and ends once, giving the credits back if no game came of it.",
    events: {
      // The generation pipeline reporting back, from an internalMutation
      // (projects.report). A kid can't say a build worked.
      server: { SUCCEEDED: {}, FAILED: { error: v.string() }, TRY_FALLBACK: {} },
      // Its project: BUILD starts it, CANCEL is a delete mid-build.
      project: { BUILD: {}, CANCEL: {} },
    },
    guards: { hasFallbackModel: "There's no other model left to try." },
    states: {
      start: { on: { BUILD: { to: "building", effect: "firstModel", description: "Its project starts a build, for a new game, a retry or an edit; it begins with the first model." } } },
      building: {
        description: "A model is generating this version; it has 20 seconds before the watchdog gives up.",
        timers: { TIMED_OUT: { at: "timeoutAt", after: BUILD_TIMEOUT_MS, description: "The watchdog: 20 seconds have passed since the build began, with no finished game." } },
        on: {
          SUCCEEDED: { to: "ready", effect: "finish", sends: [{ machine: "project", event: "BUILD_SUCCEEDED", onRefused: "ignore" }], description: "The generation pipeline reports a finished game; the project switches to it." },
          FAILED: { to: "failed", effect: "refundFailure", sends: [{ machine: "project", event: "BUILD_FAILED", onRefused: "ignore" }], description: "The pipeline reports an error it can't recover from; the credits go back, and the project hears the build failed." },
          TIMED_OUT: { to: "timedOut", effect: "refundTimeout", sends: [{ machine: "project", event: "BUILD_FAILED", onRefused: "ignore" }], description: "The watchdog gives up on the build; the credits go back, and the project hears it failed." },
          // No `to`: stays building, with the same deadline (the library keeps timeoutAt).
          TRY_FALLBACK: { guard: "hasFallbackModel", effect: "tryNextModel", description: "The current model couldn't make the game, so the pipeline moves on to the next one; the build carries on within the same 20 seconds." },
          // The project asked, so nothing is sent back to it.
          CANCEL: { to: "cancelled", effect: "refundCancel", description: "Its project was deleted mid-build; the build stops and the credits go back." },
        },
      },
      ready: { description: "The build worked: this version is a playable game." },
      failed: { description: "The pipeline gave up with an error, and the credits came back. Nothing more happens." },
      timedOut: { description: "No game arrived within 20 seconds, and the credits came back. Nothing more happens." },
      cancelled: { description: "Its project was deleted while it was building, and the credits came back." },
    },
  },
  {
    guards: {
      hasFallbackModel: (_ctx, { state }) => nextModel(state.model) !== undefined,
    },
    // Each returns the whole state it enters, but for building's timeoutAt,
    // which the library sets from the timer's `after`.
    effects: {
      firstModel: async () => ({ kind: "building", model: MODELS[0] }),
      // hasFallbackModel passed, so there is a next one.
      tryNextModel: async (_ctx, { state }) => ({ ...state, model: nextModel(state.model) ?? state.model }),
      finish: async (_ctx, { state }) => ({ kind: "ready", model: state.model, builtAt: Date.now() }),
      refundFailure: async (ctx, { row, state, event }) => ({ kind: "failed", model: state.model, error: event.error, refunded: await refund(ctx, row) }),
      refundTimeout: async (ctx, { row, state }) => ({ kind: "timedOut", model: state.model, refunded: await refund(ctx, row) }),
      refundCancel: async (ctx, { row }) => ({ kind: "cancelled", refunded: await refund(ctx, row) }),
    },
    // A build that ends tells its project. The project knows it by `from`.
    links: {
      "project.BUILD_SUCCEEDED": ({ row }) => row.projectId,
      "project.BUILD_FAILED": ({ row }) => row.projectId,
    },
  },
);

function nextModel(model: Model): Model | undefined {
  return MODELS[MODELS.indexOf(model) + 1];
}

// Credits are app data: the account gets the build's cost back, in the same
// step that ends the build, so it happens exactly once (LBI #754). A project
// or account an operator purged gets nothing, and the state says so.
async function refund(ctx: MutationCtx, row: Doc<"versions">) {
  const project = await ctx.db.get("projects", row.projectId);
  const account = project && (await ctx.db.get("accounts", project.accountId));
  if (!account) return 0;
  await ctx.db.patch("accounts", account._id, { credits: account.credits + row.cost });
  return row.cost;
}
