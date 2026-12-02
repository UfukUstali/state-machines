import { defineApp } from "convex/server";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The stateMachines component: the orders' history, their failing timers, and
// the loop that delivers the timers.
const app = defineApp();
app.use(stateMachines);
export default app;
