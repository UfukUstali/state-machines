import type { Auth } from "convex/server";
import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import schema from "../schema";
import type { Resumable } from "./states";

// Scenario 4. A user verifies their email with a magic link (15 minutes,
// resendable), then their identity with an outside provider, whose webhook
// says verified or rejected; a rejection can be appealed once.
//
// The provider's results are server events: send needs the branded ctx of
// an internalMutation, so a public mutation cannot approve its own user.
// User events need the `user` role and admin events need the `admin` role,
// checked before any guard, so no transition carries an admin check of its own.
//
// An admin can suspend from any state, and lifting returns to the state it
// interrupted: XState's history state. The library has no history states,
// and a transition has one fixed target, so this is an app pattern:
//
//   - `suspended` keeps the state it interrupted, as `resume` (states.ts).
//     Each of the seven states spreads the SUSPEND fragment, with `as const`.
//     Its effect copies the state.
//   - LIFT is one guarded branch per state it can go back to, each with a
//     `was_*` guard to pick it: a guard isn't told which branch it guards.
//     One effect serves all seven, and the library checks it returned the
//     branch's state.
//   - The provider's webhook can arrive while suspended. `suspended` takes it
//     and updates `resume`, or the result would be lost.
//
// parallel.ts is the other way, to compare: suspension as a second machine
// on the row, so the onboarding state never moves.

export const LINK_MS = 15 * 60_000;
export const MAX_RESENDS = 3;

type ResumableKind = Resumable["kind"];
// Back to where it was.
const lift = <K extends ResumableKind>(kind: K, description: string) => ({ to: kind, guard: `was_${kind}`, effect: "resume", description }) as const;
const suspend = { SUSPEND: { to: "suspended", effect: "suspend", description: "An admin suspends the user, giving a reason, at whatever stage they're at; the stage is remembered so they can go back to it." } } as const;

export const kyc = defineMachine(
  schema,
  {
    name: "kyc",
    history: false,
    table: "users",
    description: "A user's identity check: they confirm their email with a link, then an outside provider checks who they are, and a rejection can be appealed once; an admin can suspend them at any stage.",
    callers: {
      user: "Only the user themselves can do that.",
      admin: "Only an admin can do that.",
    },
    events: {
      user: { SIGN_UP: {}, VERIFY_EMAIL: { token: v.string() }, RESEND: {}, START_IDENTITY: {}, APPEAL: { message: v.string() } },
      admin: { SUSPEND: { reason: v.string() }, LIFT: {}, UPHOLD_APPEAL: {}, DENY_APPEAL: {} },
      // The identity provider's webhook (kyc/functions.ts).
      server: {
        IDENTITY_APPROVED: { inquiryId: v.string() },
        IDENTITY_DECLINED: { inquiryId: v.string(), reason: v.string() },
      },
    },
    guards: {
      tokenMatches: "That link isn't the latest one.",
      canResend: `The link was already sent ${MAX_RESENDS + 1} times.`,
      sameInquiry: "That result is for another inquiry.",
      canAppeal: "This decision was already appealed.",
      // One per state LIFT can go back to: a guard can't see which branch it guards.
      was_email_unverified: "It wasn't waiting for an email link.",
      was_link_expired: "Its link hadn't expired.",
      was_email_verified: "It wasn't at email verified.",
      was_identity_pending: "It wasn't waiting for the identity check.",
      was_verified: "It wasn't verified.",
      was_rejected: "It wasn't rejected.",
      was_appeal: "It wasn't under appeal.",
      resumesPending: "It wasn't waiting for that identity check.",
    },
    states: {
      start: { on: { SIGN_UP: { to: "email_unverified", effect: "sendFirstLink", description: "The user signs up, and a link to confirm their email, valid for 15 minutes, is sent to them." } } },
      email_unverified: {
        description: "The user has been emailed a link and has 15 minutes to open it.",
        timers: { LINK_EXPIRED: { at: "expiresAt", description: "The latest link's 15 minutes are up and the user hasn't opened it." } },
        on: {
          VERIFY_EMAIL: { to: "email_verified", guard: "tokenMatches", effect: "verifyEmail", description: "The user opens the latest link, which confirms the email address is theirs." },
          // Keep the fresh deadline as data for the email-link countdown.
          RESEND: { guard: "canResend", effect: "sendLink", description: "The user asks for a fresh link, which replaces the old one and restarts the 15 minutes; only three resends are allowed." },
          LINK_EXPIRED: { to: "link_expired", effect: "expireLink", description: "The link ran out before the user opened it." },
          ...suspend,
        },
      },
      link_expired: {
        description: "The link ran out unused; the user can ask for a new one.",
        on: { RESEND: { to: "email_unverified", guard: "canResend", effect: "sendLink", description: "The user asks for a new link and gets another 15 minutes, unless they've used up their three resends." }, ...suspend },
      },
      email_verified: {
        description: "The email is confirmed; the user still has to start the identity check.",
        on: { START_IDENTITY: { to: "identity_pending", effect: "startIdentity", description: "The user starts the identity check with the outside provider." }, ...suspend },
      },
      identity_pending: {
        description: "Waiting for the identity provider to report its decision.",
        on: {
          IDENTITY_APPROVED: { to: "verified", guard: "sameInquiry", effect: "approve", description: "The identity provider reports that this check passed, so the user is verified." },
          IDENTITY_DECLINED: { to: "rejected", guard: "sameInquiry", effect: "decline", description: "The identity provider reports that this check failed, with a reason, so the user is rejected." },
          ...suspend,
        },
      },
      verified: { description: "The user's email and identity are both confirmed.", on: { ...suspend } },
      rejected: {
        description: "The identity check failed; the user can appeal the decision once.",
        on: { APPEAL: { to: "appeal", guard: "canAppeal", effect: "appeal", description: "The user appeals the rejection with a message, which they can do only once." }, ...suspend },
      },
      appeal: {
        description: "An admin is reviewing the user's appeal against the rejection.",
        on: {
          UPHOLD_APPEAL: { to: "verified", effect: "upholdAppeal", description: "An admin accepts the appeal, so the user is verified after all." },
          DENY_APPEAL: { to: "rejected", effect: "denyAppeal", description: "An admin turns the appeal down, so the rejection stands and can't be appealed again." },
          ...suspend,
        },
      },
      suspended: {
        description: "An admin has paused the user at whatever stage they were at; that stage is remembered so they can go back to it.",
        on: {
          LIFT: [
            lift("email_unverified", "An admin lifts the suspension, and the user goes back to waiting for their email link, with a fresh 15 minutes."),
            lift("link_expired", "An admin lifts the suspension, and the user goes back to having an expired link."),
            lift("email_verified", "An admin lifts the suspension, and the user goes back to having a confirmed email, ready to start the identity check."),
            lift("identity_pending", "An admin lifts the suspension, and the user goes back to waiting for the identity provider."),
            lift("verified", "An admin lifts the suspension, and the user goes back to being verified."),
            lift("rejected", "An admin lifts the suspension, and the user goes back to being rejected."),
            lift("appeal", "An admin lifts the suspension, and the user's appeal goes back to being reviewed."),
          ],
          IDENTITY_APPROVED: { guard: "resumesPending", effect: "resultMeanwhile", description: "The identity provider approves the check while the user is suspended; they stay suspended, but will come back verified." },
          IDENTITY_DECLINED: { guard: "resumesPending", effect: "resultMeanwhile", description: "The identity provider declines the check while the user is suspended; they stay suspended, but will come back rejected." },
        },
      },
    },
  },
  {
    callers: {
      user: async (ctx, { row }) => (await ctx.auth.getUserIdentity())?.subject === row.subject,
      admin: (ctx) => isAdmin(ctx),
    },
    guards: {
      tokenMatches: (_ctx, { state, event }) => state.token === event.token,
      canResend: (_ctx, { state }) => state.resends < MAX_RESENDS,
      sameInquiry: (_ctx, { state, event }) => state.inquiryId === event.inquiryId,
      canAppeal: (_ctx, { state }) => !state.appealed,
      was_email_unverified: was("email_unverified"),
      was_link_expired: was("link_expired"),
      was_email_verified: was("email_verified"),
      was_identity_pending: was("identity_pending"),
      was_verified: was("verified"),
      was_rejected: was("rejected"),
      was_appeal: was("appeal"),
      resumesPending: (_ctx, { state, event }) => state.resume.kind === "identity_pending" && state.resume.inquiryId === event.inquiryId,
    },
    // Each returns the whole state it enters, or the one it stays in.
    effects: {
      sendFirstLink: async () => ({ kind: "email_unverified", token: newToken(), resends: 0, expiresAt: Date.now() + LINK_MS }),
      sendLink: async (_ctx, { state }) => ({ kind: "email_unverified", token: newToken(), resends: state.resends + 1, expiresAt: Date.now() + LINK_MS }),
      expireLink: async (_ctx, { state }) => ({ kind: "link_expired", resends: state.resends }),
      verifyEmail: async () => ({ kind: "email_verified", verifiedAt: Date.now() }),
      // A real app schedules an action here that opens the inquiry with the
      // provider under this reference (a mutation can't call out), and the
      // webhook comes back with it.
      startIdentity: async () => ({ kind: "identity_pending", inquiryId: `inq_${newToken()}` }),
      approve: async (_ctx, { state }) => ({ kind: "verified", inquiryId: state.inquiryId, verifiedAt: Date.now() }),
      decline: async (_ctx, { state, event }) => ({ kind: "rejected", inquiryId: state.inquiryId, reason: event.reason, appealed: false }),
      appeal: async (_ctx, { state, event }) => ({ kind: "appeal", inquiryId: state.inquiryId, reason: state.reason, message: event.message }),
      upholdAppeal: async (_ctx, { state }) => ({ kind: "verified", inquiryId: state.inquiryId, verifiedAt: Date.now() }),
      denyAppeal: async (_ctx, { state }) => ({ kind: "rejected", inquiryId: state.inquiryId, reason: state.reason, appealed: true }),
      // The state it leaves, as it is. A deadline in `resume` is only data:
      // no timer is due while suspended, and LIFT gives the link a fresh one.
      suspend: async (_ctx, { state, event }) => ({ kind: "suspended", reason: event.reason, suspendedAt: Date.now(), resume: state }),
      // Every LIFT branch: the remembered state is the next one. The types
      // allow any of the seven here; the library refuses a `kind` that isn't
      // the branch's (WRONG_STATE).
      resume: async (_ctx, { state }) =>
        state.resume.kind === "email_unverified" ? { ...state.resume, expiresAt: Date.now() + LINK_MS } : state.resume,
      // What identity_pending's own transitions would have done, again.
      resultMeanwhile: async (_ctx, { state, event }) => ({
        ...state,
        resume:
          event.type === "IDENTITY_APPROVED"
            ? { kind: "verified" as const, inquiryId: event.inquiryId, verifiedAt: Date.now() }
            : { kind: "rejected" as const, inquiryId: event.inquiryId, reason: event.reason, appealed: false },
      }),
    },
  },
);

export function newToken() {
  return crypto.randomUUID().replaceAll("-", "");
}

/** Who's asking is the caller's identity: an admin's has the admin role. */
export async function isAdmin(ctx: { auth: Auth }) {
  return (await ctx.auth.getUserIdentity())?.role === "admin";
}

function was(kind: ResumableKind) {
  return (_ctx: unknown, { state }: { state: { resume: Resumable } }) => state.resume.kind === kind;
}
