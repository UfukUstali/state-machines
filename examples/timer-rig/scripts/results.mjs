/* global process, console */
// Every order under a prefix, with each timer's lateness (its history fact's
// time less its deadline, ms), and the distribution. Usage:
//   node scripts/results.mjs <prefix> [--json file]
import { readFileSync, writeFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const url = /CONVEX_URL=(\S+)/.exec(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8"),
)[1];
const [prefix, flag, file] = process.argv.slice(2);
const client = new ConvexHttpClient(url);
const orders = [];
for (let cursor = null; ;) {
  const page = await client.query(anyApi.drive.results, {
    prefix,
    cursor,
    numItems: 100,
  });
  orders.push(...page.orders);
  if (page.isDone) break;
  cursor = page.continueCursor;
}
if (flag === "--json") writeFileSync(file, JSON.stringify(orders, null, 1));
const kinds = {};
for (const order of orders)
  kinds[order.state.kind] = (kinds[order.state.kind] ?? 0) + 1;
const byEvent = {};
for (const order of orders)
  for (const fired of order.fired)
    if (fired.lateMs !== null) (byEvent[fired.event] ??= []).push(fired.lateMs);
const pct = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
const stats = Object.fromEntries(
  Object.entries(byEvent).map(([event, list]) => {
    const sorted = list.sort((a, b) => a - b);
    return [
      event,
      {
        n: sorted.length,
        min: +sorted[0].toFixed(1),
        median: +pct(sorted, 50).toFixed(1),
        p95: +pct(sorted, 95).toFixed(1),
        max: +sorted.at(-1).toFixed(1),
        over5s: sorted.filter((ms) => ms > 5_000).length,
      },
    ];
  }),
);
const missing = orders.filter((order) =>
  order.fired.some((fired) => fired.lateMs === null),
).length;
console.log(
  JSON.stringify(
    { orders: orders.length, kinds, stats, unmatchedDeadlines: missing },
    null,
    1,
  ),
);
