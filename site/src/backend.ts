import { ConvexReactClient } from "convex/react";

const url = import.meta.env.VITE_PLAYGROUND_URL as string | undefined;
// The chapter's live example and the full playground share one connection.
export const playgroundClient = url ? new ConvexReactClient(url) : null;
