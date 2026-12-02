import { defineApp } from "convex/server";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The library's stateMachines component, from the repo root: the machines'
// history, their failing timers, and the loop that delivers the timers'
// deadlines. machines.ts passes it to defineMachines.
const app = defineApp();
app.use(stateMachines);
export default app;
