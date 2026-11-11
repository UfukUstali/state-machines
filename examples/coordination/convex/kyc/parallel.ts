import type { Auth } from "convex/server";
import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import schema from "../schema";
import { isAdmin, LINK_MS, MAX_RESENDS, newToken } from "./kyc";

// Scenario 4 the other way, to compare with kyc.ts: suspension is a second
// machine on the same row (`members.accessState`), so suspending never moves
// onboarding and lifting is one step. What it costs instead: every step a
// user takes checks `accessState` itself (the `active` guard), as XState's
// parallel regions would with `in()`. Regions can react to each other here
// only through guards, and nothing checks that a new user step has one. A
// role can't do it: a role's check sees the row's fields, not its states.
//
// Both machines are born by the same event, SIGN_UP, as the catalog requires
// of machines that share a row. Smaller than kyc.ts (no appeal), since it's
// only here to compare.

// Both machines' `user` role: the identity is the member's.
const user = async (ctx: { auth: Auth }, { row }: { row: { subject: string } }) => (await ctx.auth.getUserIdentity())?.subject === row.subject;

export const onboarding = defineMachine(
  schema,
  {
    name: "onboarding",
    history: false,
    table: "members",
    field: "onboardingState",
    description: "A member's onboarding: they confirm their email with a link, then an outside provider checks who they are; while their access is suspended they can't take a step, but the provider's result still lands.",
    callers: { user: "Only the user themselves can do that." },
    events: {
      user: { SIGN_UP: {}, VERIFY_EMAIL: { token: v.string() }, RESEND: {}, START_IDENTITY: {} },
      server: {
        IDENTITY_APPROVED: { inquiryId: v.string() },
        IDENTITY_DECLINED: { inquiryId: v.string(), reason: v.string() },
      },
    },
    guards: {
      active: "The account is suspended.",
      tokenMatches: "That link isn't the latest one.",
      canResend: `The link was already sent ${MAX_RESENDS + 1} times.`,
      sameInquiry: "That result is for another inquiry.",
    },
    states: {
      start: { on: { SIGN_UP: { to: "email_unverified", effect: "sendFirstLink", description: "The member signs up, and a link to confirm their email, valid for 15 minutes, is sent to them." } } },
      email_unverified: {
        description: "The member has been emailed a link and has 15 minutes to open it.",
        timers: { LINK_EXPIRED: { at: "expiresAt", description: "The latest link's 15 minutes are up and the member hasn't opened it; a suspension doesn't stop the clock." } },
        on: {
          VERIFY_EMAIL: { to: "email_verified", guard: ["active", "tokenMatches"], effect: "verifyEmail", description: "The member opens the latest link, which confirms the email address is theirs, unless they're suspended." },
          RESEND: { guard: ["active", "canResend"], effect: "sendLink", description: "The member asks for a fresh link, which replaces the old one and restarts the 15 minutes; not while suspended, and only three resends are allowed." },
          LINK_EXPIRED: { to: "link_expired", effect: "expireLink", description: "The link ran out before the member opened it." },
        },
      },
      link_expired: {
        description: "The link ran out unused; the member can ask for a new one.",
        on: { RESEND: { to: "email_unverified", guard: ["active", "canResend"], effect: "sendLink", description: "The member asks for a new link and gets another 15 minutes, unless they're suspended or have used up their three resends." } },
      },
      email_verified: {
        description: "The email is confirmed; the member still has to start the identity check.",
        on: { START_IDENTITY: { to: "identity_pending", guard: "active", effect: "startIdentity", description: "The member starts the identity check with the outside provider, unless they're suspended." } },
      },
      identity_pending: {
        description: "Waiting for the identity provider to report its decision.",
        on: {
          // No `active`: the provider's result lands while suspended, with no
          // extra rules and no second index.
          IDENTITY_APPROVED: { to: "verified", guard: "sameInquiry", effect: "approve", description: "The identity provider reports that this check passed, so the member is verified, even if they're suspended right now." },
          IDENTITY_DECLINED: { to: "rejected", guard: "sameInquiry", effect: "decline", description: "The identity provider reports that this check failed, so the member is rejected, even if they're suspended right now." },
        },
      },
      verified: { description: "The member's email and identity are both confirmed." },
      rejected: { description: "The identity check failed, and onboarding ends there." },
    },
  },
  {
    callers: { user },
    guards: {
      // The other machine's state is on the same row.
      active: (_ctx, { row }) => row.accessState.kind === "active",
      tokenMatches: (_ctx, { state, event }) => state.token === event.token,
      canResend: (_ctx, { state }) => state.resends < MAX_RESENDS,
      sameInquiry: (_ctx, { state, event }) => state.inquiryId === event.inquiryId,
    },
    effects: {
      sendFirstLink: async () => ({ kind: "email_unverified", token: newToken(), resends: 0, expiresAt: Date.now() + LINK_MS }),
      sendLink: async (_ctx, { state }) => ({ kind: "email_unverified", token: newToken(), resends: state.resends + 1, expiresAt: Date.now() + LINK_MS }),
      expireLink: async (_ctx, { state }) => ({ kind: "link_expired", resends: state.resends }),
      verifyEmail: async () => ({ kind: "email_verified", verifiedAt: Date.now() }),
      startIdentity: async () => ({ kind: "identity_pending", inquiryId: `inq_${newToken()}` }),
      approve: async (_ctx, { state }) => ({ kind: "verified", inquiryId: state.inquiryId, verifiedAt: Date.now() }),
      decline: async (_ctx, { state, event }) => ({ kind: "rejected", inquiryId: state.inquiryId, reason: event.reason, appealed: false }),
    },
  },
);

export const access = defineMachine(
  schema,
  {
    name: "access",
    history: false,
    table: "members",
    field: "accessState",
    description: "Whether an admin has suspended a member; it runs beside their onboarding, so a suspension blocks the member's own steps without moving their onboarding.",
    callers: { user: "Only the user themselves can do that.", admin: "Only an admin can do that." },
    events: { user: { SIGN_UP: {} }, admin: { SUSPEND: { reason: v.string() }, LIFT: {} } },
    states: {
      start: { on: { SIGN_UP: { to: "active", description: "The member signs up and starts with full access." } } },
      active: { description: "The member can take their onboarding steps.", on: { SUSPEND: { to: "suspended", effect: "suspend", description: "An admin suspends the member, giving a reason." } } },
      suspended: { description: "An admin has suspended the member, who can't take an onboarding step until it's lifted.", on: { LIFT: { to: "active", description: "An admin lifts the suspension, and the member picks up wherever their onboarding had got to." } } },
    },
  },
  {
    callers: { user, admin: (ctx) => isAdmin(ctx) },
    effects: { suspend: async (_ctx, { event }) => ({ kind: "suspended", reason: event.reason, suspendedAt: Date.now() }) },
  },
);
