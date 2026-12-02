/* global process, console, setTimeout */
// Aims at the late-timer race (scenario C): places each order just as the
// previous one's deadline passes, when the loop is delivering it and the
// queue is about to be empty, at offsets swept across that window. Usage:
//   node scripts/target.mjs <prefix> [count=16] [stepMs=2] [firstMs=0]
import { readFileSync } from "node:fs";
import { ConvexHttpClient } from "convex/browser";
import { anyApi } from "convex/server";

const url = /CONVEX_URL=(\S+)/.exec(
  readFileSync(new URL("../.env.local", import.meta.url), "utf8"),
)[1];
const [prefix = "T-", count = "16", step = "2", first = "0"] =
  process.argv.slice(2);
const client = new ConvexHttpClient(url);
const placed = [];
let dueAt = 0;
for (let index = 0; index < Number(count); index++) {
  const offset = Number(first) + index * Number(step);
  if (dueAt)
    while (Date.now() < dueAt + offset)
      await new Promise((resolve) =>
        setTimeout(resolve, Math.max(0, dueAt + offset - Date.now() - 1)),
      );
  const sentAt = Date.now();
  const result = await client.mutation(anyApi.drive.placeTimed, {
    customer: `${prefix}${String(index).padStart(3, "0")}`,
  });
  placed.push({
    index,
    offset,
    sentAt,
    sinceDue: dueAt ? sentAt - dueAt : null,
    dueAt: result.dueAt,
  });
  dueAt = result.dueAt;
}
console.log(JSON.stringify(placed));
