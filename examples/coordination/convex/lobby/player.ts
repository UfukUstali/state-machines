import { defineMachine } from "@convex-dev/state-machines";
import schema from "../schema";

// Scenario 2, the child. One player in one match: joined, ready, playing, and
// out (left, or won). Leaving tells the match, which passes the host on,
// cancels a countdown or ends the match (match.ts).
//
// SEAT, MATCH_STARTED and WON come only from the match, so no caller can
// send them and they need no guards. A player is born only by the match's
// JOIN step: SEAT is its start event, and only the match sends it.
//
// Ignore isolates a refusal anywhere below it, a rollback link's included. An
// active match must agree with the leave and its winner, so LEAVE uses rollback
// there. Only a finished or missing match may refuse the news without undoing
// the leave.
const leaving = { to: "left", effect: "leave" } as const;
const leave = [
  { ...leaving, guard: "matchActive", sends: [{ machine: "match", event: "PLAYER_LEFT", onRefused: "rollback" }], description: "The player leaves while the match is still on; the match must take the news, so it can pass the host on, call off a countdown or end the game." },
  { ...leaving, sends: [{ machine: "match", event: "PLAYER_LEFT", onRefused: "ignore" }], description: "The player leaves a match that has already ended or been removed; the match is told, but it's fine if it no longer cares." },
] as const;

export const player = defineMachine(
  schema,
  {
    name: "player",
    table: "players",
    description: "One player in one match, from joining the lobby through getting ready and playing, until they leave or win.",
    callers: { anyone: "Anyone can." },
    events: {
      anyone: { READY: {}, LEAVE: {} },
      match: { SEAT: {}, MATCH_STARTED: {}, WON: {} },
    },
    guards: { matchActive: "The match has ended or been removed." },
    states: {
      start: { on: { SEAT: { to: "joined", description: "Someone joins a match's lobby, and the match seats them as a new player." } } },
      joined: { description: "The player is in the lobby but not ready yet.", on: { READY: { to: "ready", description: "The player says they're ready to play." }, LEAVE: leave } },
      ready: { description: "The player is ready and waiting for the match to start.", on: { MATCH_STARTED: { to: "playing", description: "The countdown ended and the match began, so the player starts playing." }, LEAVE: leave } },
      playing: { description: "The player is in the running match.", on: { WON: { to: "won", effect: "win", description: "Everyone else has dropped out, so the match names this player the winner." }, LEAVE: leave } },
      won: { description: "The player was the last one standing." },
      left: { description: "The player left the lobby or the match." },
    },
  },
  {
    callers: { anyone: () => true },
    guards: {
      matchActive: async (ctx, { row }) => {
        const parent = await ctx.db.get("matches", row.matchId);
        return parent !== null && parent.state.kind !== "finished" && parent.state.kind !== "abandoned";
      },
    },
    effects: {
      leave: async () => ({ kind: "left", leftAt: Date.now() }),
      win: async () => ({ kind: "won", wonAt: Date.now() }),
    },
    links: {
      "match.PLAYER_LEFT": ({ row }) => row.matchId,
    },
  },
);
