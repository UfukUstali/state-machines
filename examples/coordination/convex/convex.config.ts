import { defineApp } from "convex/server";
import machineHistory from "../../../convex/lib/history/convex.config";

// The machines' history, as a component: machines.ts passes it to defineMachines.
const app = defineApp();
app.use(machineHistory);
export default app;
