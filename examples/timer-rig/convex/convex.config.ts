import { defineApp } from "convex/server";
import batchWorker from "@convex-dev/batch-worker/convex.config.js";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The machines' history and failing timers are the library's stateMachines
// component. The deadline timers run on one Batch Worker loop. To see its
// pings and sleeps in `npx convex logs`, pass it { env: { LOG_LEVEL: "DEBUG" } }.
const app = defineApp();
app.use(stateMachines);
app.use(batchWorker);
export default app;
