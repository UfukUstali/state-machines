// Writes src/data/<example>.json: each example app's machines, as its catalog
// sees them (rules, descriptions, and the states' data read off the schema).
// The site draws every diagram from these, so they're the real rules, not copies.
//   npx tsx site/scripts/manifests.ts   (from the repo root)
import { writeFileSync } from "node:fs";
import { machines as letsBuildIt } from "../../examples/lets-build-it/convex/machines";
import { machines as business } from "../../examples/business/convex/machines";
import { machines as coordination } from "../../examples/coordination/convex/machines";

const out = new URL("../src/data/", import.meta.url);
for (const [name, catalog] of Object.entries({ letsBuildIt, business, coordination })) {
  writeFileSync(new URL(`${name}.json`, out), JSON.stringify(catalog.manifests, null, 2) + "\n");
  console.log(name, catalog.manifests.map((manifest) => manifest.name).join(", "));
}
