import { viewerArgs } from "@convex-dev/state-machines";
import { query } from "./_generated/server";
import { mutation } from "./functions";
import { machines } from "./machines";

// What the viewer (viewer/, at the repo root) asks for: these machines as
// they are, drawn from the rules they run, and each row through `survey`.
// The page calls public functions, so who may call them is this file's to
// say. Here it's the deployment: both are off until its environment turns
// them on, and with reading off every query answers null.
//   npx convex env set MACHINES_VIEWER 1        the viewer's reads
//   npx convex env set MACHINES_VIEWER_SEND 1   and "try it": an operator's send and create, past the roles' checks
// Sending is for a dev deployment only: anyone who can reach it can then move
// any row as any role. A real app would check who's asking instead
// (`read: async (ctx) => isAdmin(await ctx.auth.getUserIdentity())`), and
// leave `send` out.
declare const process: { env: Record<string, string | undefined> };
const viewer = machines.viewer({
  read: () => process.env.MACHINES_VIEWER === "1",
  send: () => process.env.MACHINES_VIEWER_SEND === "1",
});

export const overview = query({ args: viewerArgs.overview, handler: viewer.overview });
export const counts = query({ args: viewerArgs.counts, handler: viewer.counts });
export const rows = query({ args: viewerArgs.rows, handler: viewer.rows });
export const row = query({ args: viewerArgs.row, handler: viewer.row });
export const send = mutation({ args: viewerArgs.send, handler: viewer.send });
// A public demo (the docs site's playground) caps how many orders anyone can make between its resets.
export const create = mutation({
  args: viewerArgs.create,
  handler: async (ctx, args) => {
    const most = Number(process.env.MACHINES_VIEWER_MAX_ROWS ?? Infinity);
    if ((await ctx.db.query("orders").take(most)).length >= most) return { status: "rejected" as const, code: "NOT_ALLOWED", reasons: ["The playground is full until its next reset, within the hour."] };
    return await viewer.create(ctx, args);
  },
});
