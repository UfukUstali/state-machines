import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import { signedInAs } from "../lib/auth";
import schema from "../schema";
import { approval, MAX_APPROVERS, roundOf } from "./approval";

// A document's review, on `documents.state`. Submitting creates one approval
// row per approver, declared with its machine and REQUEST start event; the
// effect uses its supplied `create`. Each decision comes back as a link from
// the approval. The join: APPROVED moves the document only when every
// approval of the round is approved (a guard that reads them); REJECTED reads
// the deciding approval for its reason, and closes the round's other
// approvals with one fan-out link. Those that have decided already refuse it,
// the rejection stands, and their refusals are recorded in the review's
// history.

// From draft, or from rejected as the next round.
const submit = { to: "in_review", guard: "hasApprovers", effect: "submit", creates: { machine: "approval", event: "REQUEST" }, description: "The owner sends the document for review to the approvers they name; each one is asked for a decision in a new round." } as const;

export const review = defineMachine(
  schema,
  {
    name: "review",
    table: "documents",
    description: "A document going through sign-off: its owner names the approvers, and it is approved when they all approve, or rejected as soon as one rejects.",
    callers: { owner: "Only the document's owner can do that." },
    events: {
      owner: { CREATE: {}, SUBMIT: { approvers: v.array(v.string()) } },
      // Only an approval's links can deliver these.
      approval: { APPROVED: {}, REJECTED: {} },
    },
    guards: {
      hasApprovers: `Name between 1 and ${MAX_APPROVERS} approvers, each once.`,
      allApproved: "Other approvers still have to decide.",
    },

    states: {
      start: { on: { CREATE: { to: "draft", description: "The owner creates a new document." } } },
      draft: { description: "The owner is still writing the document; nobody has been asked to review it yet.", on: { SUBMIT: submit } },
      in_review: {
        description: "The document is with its approvers for this round, waiting for every one of them to decide.",
        on: {
          APPROVED: [
            { to: "approved", guard: "allApproved", effect: "approve", description: "The last approver of the round approves, so the document is approved." },
            // Stays: nothing changes but the history.
            { description: "An approver approves but others still have to decide; the document stays in review." },
          ],
          REJECTED: {
            to: "rejected",
            effect: "reject",
            sends: [{ machine: "approval", event: "ROUND_CLOSED", onRefused: "ignore" }],
            description: "One approver rejects the document, which ends the round at once; the others no longer need to decide.",
          },
        },
      },
      approved: { description: "Every approver in the round approved the document; it is signed off." },
      rejected: { description: "An approver rejected the document, with a reason; the owner can change it and submit it again for a new round.", on: { SUBMIT: submit } },
    },
  },
  {
    callers: { owner: signedInAs("ownerId") },
    guards: {
      hasApprovers: (_ctx, { event }) =>
        event.approvers.length > 0 && event.approvers.length <= MAX_APPROVERS && new Set(event.approvers).size === event.approvers.length,
      allApproved: async (ctx, { id, state }) => (await roundOf(ctx.db, id, state.round)).every((item) => item.state.kind === "approved"),
    },
    effects: {
      submit: async (_ctx, { id, state, event, create }) => {
        const round = state.kind === "rejected" ? state.round + 1 : 1;
        for (const approverId of event.approvers) await create(approval, { documentId: id, round, approverId }, { type: "REQUEST" });
        return { kind: "in_review", round, submittedAt: Date.now() };
      },
      approve: async (_ctx, { state }) => ({ kind: "approved", round: state.round, approvedAt: Date.now() }),
      reject: async (ctx, { state, from }) => {
        const id = ctx.db.normalizeId("approvals", from.id);
        const decision = id && (await ctx.db.get("approvals", id));
        if (!decision || decision.state.kind !== "rejected") throw new Error("Rejecting approval is missing its decision.");
        return {
          kind: "rejected",
          round: state.round,
          rejectedBy: decision.approverId,
          reason: decision.state.reason,
          rejectedAt: Date.now(),
        };
      },
    },
    links: {
      // The round's other approvals: a fan-out, found by a query.
      "approval.ROUND_CLOSED": async ({ db, id, next }) =>
        (await roundOf(db, id, next.round)).filter((item) => item.approverId !== next.rejectedBy).map((item) => item._id),
    },
  },
);
