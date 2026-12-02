import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

// The playground's hourly fresh start (demo.ts): only where DEMO_RESET is on.
// The timers need no cron: their loop sleeps until the next deadline.
const crons = cronJobs();
crons.interval("demo refresh", { hours: 1 }, internal.demo.refresh, {});
export default crons;
