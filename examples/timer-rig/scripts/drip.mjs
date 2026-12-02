/* global process, console, setTimeout */
// Places one order every `every` ms for `seconds` s, each due 10 s later
// (scenario C), against the local backend in .env.local. Usage:
//   node scripts/drip.mjs <prefix> [seconds=90] [every=250] [jitter]
// With `jitter`, each gap is random between 0.4x and 1.6x `every`, so places land at any phase of the loop.
import { readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const url = /CONVEX_URL=(\S+)/.exec(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8"),
)[1];
const [prefix = "C-", seconds = "90", every = "250", jitter] =
  process.argv.slice(2);
const client = new ConvexHttpClient(url);
const startedAt = Date.now();
let placed = 0,
  failed = 0;
const pending = [];
let due = startedAt;
for (let index = 0; Date.now() - startedAt < Number(seconds) * 1000; index++) {
  due +=
    index === 0
      ? 0
      : jitter
        ? Number(every) * (0.4 + 1.2 * Math.random())
        : Number(every);
  while (Date.now() < due)
    await new Promise((resolve) => setTimeout(resolve, due - Date.now()));
  pending.push(
    client
      .mutation(anyApi.drive.place, {
        customer: `${prefix}${String(index).padStart(4, "0")}`,
      })
      .then(
        () => placed++,
        (error) => (
          failed++,
          console.error(index, String(error).slice(0, 200))
        ),
      ),
  );
}
await Promise.all(pending);
console.log(JSON.stringify({ placed, failed, startedAt, endedAt: Date.now() }));
