// A local teaching model, not the Convex runtime. One set of rules drives the
// editable excerpt, the viewer's manifest and the events the preview accepts.
import type { HistoryEntry, Manifest, SendResult } from "@viewer/types";

export type Kind = "noApp" | "building" | "ready" | "timedOut";
export type State = { kind: "noApp" | "ready" | "timedOut" } | { kind: "building"; attempt?: number };
type Move = { to?: Kind; guard?: "hasAttempts"; effect?: "firstAttempt" | "nextAttempt" };
type StateRule = { on: Record<string, Move>; after?: number };
export type Rules = { event: string; guarded: boolean; timed: boolean; states: Partial<Record<Kind, StateRule>> };
export type Preview = { state: State; deadline?: number; history: HistoryEntry[]; result?: SendResult };

export const fresh = (): Preview => ({ state: { kind: "noApp" }, history: [] });

export function eventProblem(name: string): string | null {
  if (!/^[A-Z][A-Z0-9_]{0,17}$/.test(name)) return "Use a name like START, up to 18 letters, numbers or underscores.";
  if (["SUCCEEDED", "RETRY", "TIMED_OUT", "CREATE"].includes(name)) return `${name} already has a job in this example. Choose another name.`;
  return null;
}

export function rulesFor(chapter: number, event = "BUILD", to: Kind = "building"): Rules {
  const guarded = chapter >= 3;
  const timed = chapter >= 4;
  return {
    event, guarded, timed,
    states: {
      noApp: { on: { [event]: { to, ...(guarded && to === "building" ? { effect: "firstAttempt" as const } : {}) } } },
      building: {
        on: {
          SUCCEEDED: { to: "ready" },
          ...(guarded ? { RETRY: { guard: "hasAttempts" as const, effect: "nextAttempt" as const } } : {}),
          ...(timed ? { TIMED_OUT: { to: "timedOut" as const } } : {}),
        },
        ...(timed ? { after: 20_000 } : {}),
      },
      ready: { on: {} },
      ...(timed ? { timedOut: { on: {} } } : {}),
    },
  };
}

/** Refused events keep both state and deadline. A self-transition keeps its timer. */
export function advance(current: Preview, rules: Rules, event: string, at: number): Preview {
  const from = current.state.kind;
  const move = rules.states[from]?.on[event];
  const known = Object.values(rules.states).some((state) => event in state!.on);
  let result: SendResult;
  if (!known) result = { status: "rejected", code: "INVALID_EVENT", reasons: [`${event} is not declared in this preview.`] };
  else if (!move) result = { status: "rejected", code: "NOT_ACCEPTED", reasons: [`${event} is not accepted from ${from}.`] };
  else if (move.guard && (current.state.kind !== "building" || (current.state.attempt ?? 1) >= 3))
    result = { status: "rejected", code: "GUARD_BLOCKED", reasons: ["All three attempts have been used."] };
  else result = { status: "done", from, to: move.to ?? from, created: {} };

  let state = current.state;
  let deadline = current.deadline;
  if (result.status === "done" && move) {
    state = move.to ? { kind: move.to } : state;
    if (move.effect === "firstAttempt") state = { kind: "building", attempt: 1 };
    if (move.effect === "nextAttempt" && state.kind === "building") state = { ...state, attempt: (state.attempt ?? 1) + 1 };
    if (result.to !== from) {
      const after = rules.states[result.to as Kind]?.after;
      deadline = after === undefined ? undefined : at + after;
    }
  }
  const entry: HistoryEntry = { kind: result.status === "done" ? "step" : "refused", event, from, to: state.kind, by: "local preview", reasons: result.status === "rejected" ? result.reasons : [], at };
  return { state, deadline, result, history: [entry, ...current.history].slice(0, 20) };
}

export function manifestFor(rules: Rules): Manifest {
  const transitions = Object.entries(rules.states).flatMap(([from, rule]) => Object.entries(rule!.on).map(([event, move]) => ({
    from, event, to: move.to ?? null, guards: move.guard ? [move.guard] : [], effect: move.effect, sends: [], creates: [],
    description: move.guard ? "Try the next attempt if fewer than three have been used." : `${event} moves the project to ${move.to ?? from}.`,
  })));
  return {
    name: "projectPreview", table: "projects", field: "state", history: true, callers: {},
    description: "A local preview of a project's lifecycle.",
    guards: rules.guarded ? { hasAttempts: "All three attempts have been used." } : {},
    states: Object.entries(rules.states).map(([kind, rule]) => ({
      kind,
      data: kind === "building" && rules.guarded ? ["attempt"] : [],
      fields: kind === "building" && rules.guarded ? [{ name: "attempt", type: "number", optional: false }] : [],
      final: Object.keys(rule!.on).length === 0,
      timers: rule!.after ? [{ event: "TIMED_OUT", after: rule!.after, description: "Stop waiting after 20 seconds." }] : [],
    })),
    events: [...new Set(transitions.map((transition) => transition.event))].map((type) => ({ type, from: "server", fields: [] })),
    transitions,
  };
}
