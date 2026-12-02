import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

// Every five minutes, machines:checkTimers throws while a timer's step is
// failing (a receiver's bug), so it shows in the logs and the dashboard
// without an operator asking. The loop retries it on its own.
const crons = cronJobs();
crons.interval("failed timers", { minutes: 5 }, internal.machines.checkTimers, {});
// The playground's hourly fresh start (demo.ts): only where DEMO_RESET is on.
crons.interval("demo refresh", { hours: 1 }, internal.demo.refresh, {});
export default crons;
