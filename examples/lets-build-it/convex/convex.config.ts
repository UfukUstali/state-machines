import { defineApp } from "convex/server";
import stateMachines from "@convex-dev/state-machines/convex.config.js";

const app = defineApp();
app.use(stateMachines);
export default app;
