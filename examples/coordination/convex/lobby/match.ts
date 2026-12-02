import { v } from "convex/values";
import { defineMachine } from "@convex-dev/state-machines";
import type { Id } from "../_generated/dataModel";
import type { DatabaseReader } from "../_generated/server";
import schema from "../schema";
import { player } from "./player";

// Scenario 2, the parent. A lobby fills up, the host starts a 10-second
// countdown once everyone's ready, and the match runs until one player is
// left. JOIN is the match's step, and it creates the player (`creates`), so
// the match hears of every arrival; the result returns the new child ID. A
// player's LEAVE tells the match (a link to `row.matchId`).
//
// Conditions over children are guards that count the players' rows. Which
// branch of PLAYER_LEFT runs is decided after the leaving player's row is
// saved, so the count already leaves them out. Starting the players and
// telling the winner are declared links: the library sends them once the
// match's row is saved, to the rows their resolver finds.

export const COUNTDOWN_MS = 10_000;

export const match = defineMachine(
  schema,
  {
    name: "match",
    table: "matches",
    description: "A game lobby that fills with players, counts down once everyone's ready and the host starts it, and runs until one player is left.",
    // Nobody signs in to a lobby: its events are public, and the host role
    // reads the identity's subject as the player's ID.
    callers: { anyone: "Anyone can.", host: "Only the host can start the match." },
    events: {
      anyone: { CREATE: {}, JOIN: { name: v.string() } },
      host: { START: {} },
      player: { PLAYER_LEFT: {} },
    },
    guards: {
      hasRoom: "The match is full.",
      enoughPlayers: "There aren't enough players yet.",
      everyoneReady: "Not everyone is ready.",
      nobodyLeft: "Players are still in the match.",
      oneLeft: "More than one player is still playing.",
    },
    states: {
      start: { on: { CREATE: { to: "empty", description: "Someone opens a new lobby; it stays empty until the first player joins." } } },
      empty: {
        description: "A new lobby with nobody in it yet; the first player to join becomes the host.",
        on: { JOIN: { to: "waiting", effect: "seatHost", creates: { machine: "player", event: "SEAT" }, description: "The first player joins and becomes the host." } },
      },
      waiting: {
        description: "The lobby is open: players join and get ready, and the host starts the match once enough of them are ready.",
        on: {
          // No `to`: stays waiting, with a player more.
          JOIN: { guard: "hasRoom", effect: "seatPlayer", creates: { machine: "player", event: "SEAT" }, description: "Another player joins, as long as the lobby isn't full." },
          START: { to: "countdown", guard: ["enoughPlayers", "everyoneReady"], effect: "startCountdown", description: "The host starts the match once there are enough players and all of them are ready, which begins a 10-second countdown." },
          PLAYER_LEFT: [
            { to: "abandoned", guard: "nobodyLeft", effect: "abandon", description: "The last player in the lobby leaves, so it's abandoned." },
            { effect: "passHost", description: "A player leaves but others are still in the lobby; if the host left, whoever has been in the lobby longest becomes host." },
          ],
        },
      },
      countdown: {
        description: "The match is about to begin; any player leaving now calls it off.",
        timers: { GO: { at: "startsAt", after: COUNTDOWN_MS, description: "Ten seconds have passed since the host started the countdown." } },
        on: {
          GO: { to: "in_progress", effect: "startMatch", sends: [{ machine: "player", event: "MATCH_STARTED", onRefused: "ignore" }], description: "The countdown ends, so the match begins and every ready player starts playing." },
          PLAYER_LEFT: [
            { to: "abandoned", guard: "nobodyLeft", effect: "abandon", description: "The last player leaves during the countdown, so the lobby is abandoned." },
            // Leaving the state leaves its deadline behind.
            { to: "waiting", effect: "passHost", description: "A player leaves during the countdown, so it's called off and the lobby goes back to waiting; if the host left, whoever has been in the lobby longest becomes host." },
          ],
        },
      },
      in_progress: {
        description: "The match is being played, with no host, until only one player is left.",
        on: {
          PLAYER_LEFT: [
            { to: "finished", guard: "oneLeft", effect: "finish", sends: [{ machine: "player", event: "WON", onRefused: "rollback" }], description: "A player drops out and only one is still playing, so the match ends and that player is told they won." },
            // It writes no row (a step that changes nothing writes nothing),
            // only history.
            { description: "A player drops out but others are still playing, so the match carries on." },
          ],
        },
      },
      finished: { description: "The match is over; the last player standing won." },
      abandoned: { description: "Everyone left before the match got going." },
    },
  },
  {
    callers: {
      anyone: () => true,
      host: async (ctx, { id }) => {
        const row = id && (await ctx.db.get("matches", id));
        return !!row && "host" in row.state && (await ctx.auth.getUserIdentity())?.subject === row.state.host;
      },
    },
    guards: {
      hasRoom: async (ctx, { id, row }) => (await inMatch(ctx.db, id)).length < row.maxPlayers,
      enoughPlayers: async (ctx, { id, row }) => (await inMatch(ctx.db, id)).length >= row.minPlayers,
      everyoneReady: async (ctx, { id }) => (await inMatch(ctx.db, id)).every((item) => item.state.kind === "ready"),
      nobodyLeft: async (ctx, { id }) => (await inMatch(ctx.db, id)).length === 0,
      oneLeft: async (ctx, { id }) => (await playing(ctx.db, id)).length === 1,
    },
    // Each returns the whole state it enters, or the one it stays in.
    effects: {
      seatHost: async (_ctx, { id, event, create }) => ({
        kind: "waiting",
        host: await create(player, { matchId: id, name: event.name }, { type: "SEAT" }),
      }),
      seatPlayer: async (_ctx, { id, state, event, create }) => {
        await create(player, { matchId: id, name: event.name }, { type: "SEAT" });
        return state;
      },
      startCountdown: async (_ctx, { state }) => ({ kind: "countdown", host: state.host }),
      // From waiting (stays) and countdown (back to waiting). The sender's `from.id`
      // says who left; nobodyLeft ran first, so someone's still in.
      passHost: async (ctx, { id, state, from }) => ({
        kind: "waiting",
        host: state.host === from.id ? (await inMatch(ctx.db, id))[0]._id : state.host,
      }),
      startMatch: async () => ({ kind: "in_progress", startedAt: Date.now() }),
      // The last one standing.
      finish: async (ctx, { id }) => ({ kind: "finished", winner: (await playing(ctx.db, id))[0]._id, finishedAt: Date.now() }),
      abandon: async () => ({ kind: "abandoned", abandonedAt: Date.now() }),
    },
    links: {
      // Every ready player starts playing, once the match's row says so.
      "player.MATCH_STARTED": async ({ db, id }) =>
        (
          await db
            .query("players")
            .withIndex("by_match_state", (q) => q.eq("matchId", id).eq("state.kind", "ready"))
            .take(100)
        ).map((item) => item._id),
      // The winner is the finished state's own data: the step can't finish
      // without naming her, and the library tells her.
      "player.WON": ({ next }) => next.winner,
    },
  },
);

/** Players still in the match (not left), in the order they joined. */
async function inMatch(db: DatabaseReader, matchId: Id<"matches">) {
  const rows = await db
    .query("players")
    .withIndex("by_match", (q) => q.eq("matchId", matchId))
    .take(100);
  return rows.filter((item) => item.state.kind !== "left");
}

async function playing(db: DatabaseReader, matchId: Id<"matches">) {
  return await db
    .query("players")
    .withIndex("by_match_state", (q) => q.eq("matchId", matchId).eq("state.kind", "playing"))
    .take(100);
}
