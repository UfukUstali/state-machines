import { defineApp } from "convex/server";
import machineHistory from "../../../convex/lib/history/convex.config";

// The machines' history is the library's machineHistory component, from the
// repo root. machines.ts passes it to defineMachines.
const app = defineApp();
app.use(machineHistory);
export default app;
