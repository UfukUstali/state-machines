import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import schema from "../schema";

// Scenario 3, the child. One revision of a post goes through review once:
// draft, in review, scheduled (days away) or published straight away, and
// superseded when a later one is published. Publishing tells the post (a
// link to `row.postId`), and the post tells the revision it replaces.
//
// The scheduled publish is the state's timer, due at `publishAt`: leaving
// `scheduled` cancels it, and rescheduling moves it.
//
// Manual publication rolls back if its post refuses. A timer's own link must
// ignore, so scheduled publication checks the parent first and discards an
// orphan. Forced purge does not cascade. Without that guard, an orphan could
// be called published (publishing.test.ts).

const published = { to: "published", effect: "publish", sends: [{ machine: "post", event: "REVISION_PUBLISHED", onRefused: "rollback" }], description: "Someone publishes the revision now, and the post makes it live in place of the one before." } as const;
const withdraw = { POST_ARCHIVED: { to: "discarded", effect: "discard", description: "The post was archived before this revision went live, so the revision is withdrawn." } } as const;

export const revision = defineMachine(
  schema,
  {
    name: "revision",
    table: "revisions",
    description: "One revision of a post's content, which goes through review once: written, reviewed, then published straight away or at a set time, until a later revision replaces it.",
    callers: { anyone: "Anyone can." },
    events: {
      anyone: {
        SUBMIT: {},
        REQUEST_CHANGES: {},
        PUBLISH: {},
        // Also reschedules, from `scheduled`.
        SCHEDULE: { publishAt: v.number() },
        UNSCHEDULE: {},
        DISCARD: {},
      },
      post: { OPEN: {}, SUPERSEDED: {}, POST_ARCHIVED: {} },
    },
    guards: { inFuture: "The publish time has to be in the future.", postOpen: "The post was archived or removed." },
    states: {
      start: { on: { OPEN: { to: "draft", description: "An author starts editing the post, which opens this revision as a new draft." } } },
      draft: {
        description: "The author is writing this revision.",
        on: {
          SUBMIT: { to: "in_review", effect: "submit", description: "The author sends the revision for review." },
          DISCARD: { to: "discarded", effect: "discard", description: "The author throws the revision away." },
          ...withdraw,
        },
      },
      in_review: {
        description: "The revision is waiting for a reviewer to publish it, schedule it or send it back.",
        on: {
          REQUEST_CHANGES: { to: "draft", description: "The reviewer sends it back to the author for changes." },
          PUBLISH: { ...published },
          SCHEDULE: { to: "scheduled", guard: "inFuture", effect: "schedule", description: "The reviewer approves it to go live at a set time in the future." },
          ...withdraw,
        },
      },
      scheduled: {
        description: "Approved and waiting to go live at its publish time, which may be days away.",
        timers: { PUBLISH_DUE: { at: "publishAt", description: "The publish time chosen for this revision has arrived." } },
        on: {
          // Stays scheduled, with the new time: the timer moves with it.
          SCHEDULE: { guard: "inFuture", effect: "schedule", description: "Someone picks a new publish time in the future, and the revision waits for that instead." },
          UNSCHEDULE: { to: "in_review", effect: "submit", description: "Someone calls off the scheduled time, so the revision goes back to review." },
          PUBLISH: { ...published },
          PUBLISH_DUE: [
            { ...published, guard: "postOpen", sends: [{ machine: "post", event: "REVISION_PUBLISHED", onRefused: "ignore" }], description: "The publish time arrives and the post is still open, so the revision goes live." },
            { to: "discarded", effect: "discard", description: "The publish time arrives but the post has been archived or removed, so the revision is thrown away instead of going live." },
          ],
          ...withdraw,
        },
      },
      published: {
        description: "This is the post's live revision, or was until the post was taken down.",
        on: { SUPERSEDED: { to: "superseded", effect: "supersede", description: "A later revision of the post was published and replaced this one." } },
      },
      superseded: { description: "A later revision replaced this one." },
      discarded: { description: "Thrown away by its author, or withdrawn because its post was archived or removed before it went live." },
    },
  },
  {
    callers: { anyone: () => true },
    guards: {
      inFuture: (_ctx, { event }) => event.publishAt > Date.now(),
      postOpen: async (ctx, { row }) => {
        const parent = await ctx.db.get("posts", row.postId);
        return parent !== null && parent.state.kind !== "archived";
      },
    },
    // Each returns the whole state it enters, or the one it stays in.
    effects: {
      submit: async () => ({ kind: "in_review", submittedAt: Date.now() }),
      schedule: async (_ctx, { event }) => ({ kind: "scheduled", publishAt: event.publishAt }),
      publish: async () => ({ kind: "published", publishedAt: Date.now() }),
      supersede: async (_ctx, { state }) => ({ kind: "superseded", publishedAt: state.publishedAt, supersededAt: Date.now() }),
      discard: async () => ({ kind: "discarded", discardedAt: Date.now() }),
    },
    links: {
      "post.REVISION_PUBLISHED": ({ row }) => row.postId,
    },
  },
);
