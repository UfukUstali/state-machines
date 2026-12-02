import { defineApp } from "convex/server";
import batchWorker from "@convex-dev/batch-worker/convex.config.js";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The machines' history and failing timers are the stateMachines component.
// The watchdog's deadlines are delivered by one Batch Worker loop.
const app = defineApp();
app.use(stateMachines);
app.use(batchWorker);
export default app;
