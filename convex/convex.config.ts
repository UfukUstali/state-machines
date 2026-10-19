import { defineApp } from "convex/server";
import machineHistory from "./lib/history/convex.config";

const app = defineApp();
app.use(machineHistory);
export default app;
