import { defineApp } from "convex/server";
import batchWorker from "@convex-dev/batch-worker/convex.config.js";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The machines' history and failing timers are the library's stateMachines
// component, from the repo root. The timers' deadlines are delivered by one
// Batch Worker loop. machines.ts passes both to defineMachines.
const app = defineApp();
app.use(stateMachines);
app.use(batchWorker);
export default app;
