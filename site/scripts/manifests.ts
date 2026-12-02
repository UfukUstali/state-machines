// Writes src/data/coffee.json: the coffee example's machines, as its catalog
// sees them (rules, descriptions, and the states' data read off the schema),
// and src/data/coffee-limits.json: the numbers its code uses that the rules
// don't carry, such as the shot limit its guard checks. The site draws every
// diagram and the page 5 board from these, so they're the real rules, not copies.
//   npx tsx site/scripts/manifests.ts   (from the repo root)
import { mkdirSync, writeFileSync } from "node:fs";
import { machines } from "../../examples/coffee/convex/machines";
import { MAX_SHOTS } from "../../examples/coffee/convex/order";

const out = new URL("../src/data/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("coffee.json", out), JSON.stringify(machines.manifests, null, 2) + "\n");
writeFileSync(new URL("coffee-limits.json", out), JSON.stringify({ maxShots: MAX_SHOTS }, null, 2) + "\n");
console.log("coffee", machines.manifests.map((manifest) => manifest.name).join(", "));
