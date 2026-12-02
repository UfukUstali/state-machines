import { defineApp } from "convex/server";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The library's stateMachines component: the machines' history, their failing
// timers, and the loop that delivers the deadline timers. To see the loop's
// pings and sleeps in `npx convex logs`, pass it
// { env: { TIMERS_LOG_LEVEL: "DEBUG" } }.
const app = defineApp();
app.use(stateMachines);
export default app;
