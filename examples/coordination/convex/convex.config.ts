import { defineApp } from "convex/server";
import batchWorker from "@convex-dev/batch-worker/convex.config.js";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The machines' history and failing timers, as a component: machines.ts
// passes it to defineMachines. The deadline timers run on one Batch Worker loop.
const app = defineApp();
app.use(stateMachines);
app.use(batchWorker);
export default app;
