import { defineApp } from "convex/server";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The stateMachines component: the machines' history, their failing timers,
// and the loop that delivers the watchdog's deadlines.
const app = defineApp();
app.use(stateMachines);
export default app;
