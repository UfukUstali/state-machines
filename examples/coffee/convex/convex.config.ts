import { defineApp } from "convex/server";
import batchWorker from "@convex-dev/batch-worker/convex.config.js";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The orders' history and failing timers are the stateMachines component.
// The timers run on one Batch Worker loop.
const app = defineApp();
app.use(stateMachines);
app.use(batchWorker);
export default app;
