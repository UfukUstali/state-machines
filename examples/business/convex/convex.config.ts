import { defineApp } from "convex/server";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

// The machines' history is the library's machineHistory component, from the
// repo root. machines.ts passes it to defineMachines.
const app = defineApp();
app.use(stateMachines);
export default app;
