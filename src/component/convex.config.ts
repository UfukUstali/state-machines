import { defineComponent } from "convex/server";
import { v } from "convex/values";
import batchWorker from "@convex-dev/batch-worker/convex.config.js";

// The machines' history, the failing timers' records, and the one Batch Worker
// loop that delivers every timer, as this component's own child. An app
// installs it in convex/convex.config.ts and passes `components.stateMachines`
// to defineMachines. Machines with `history: false` and no timers never call it.
// `TIMERS_LOG_LEVEL` is the loop's: `app.use(stateMachines, { env: { TIMERS_LOG_LEVEL: "DEBUG" } })`
// shows its pings and sleeps in the logs.
const logLevel = v.union(v.literal("DEBUG"), v.literal("TRACE"), v.literal("INFO"), v.literal("REPORT"), v.literal("WARN"), v.literal("ERROR"));
const component = defineComponent("stateMachines", { env: { TIMERS_LOG_LEVEL: v.optional(logLevel) } });
component.use(batchWorker, { env: { LOG_LEVEL: component.env.TIMERS_LOG_LEVEL } });
export default component;
