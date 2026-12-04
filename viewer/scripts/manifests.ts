// Writes src/data/<example>.manifests.json from each example's catalog (scripts/catalogs.ts), so the dev entry
// and the layout tests draw the examples' real rules. scripts/manifests.test.ts fails when one is out of date.
//   npx tsx scripts/manifests.ts   (from viewer/)
import { mkdirSync, writeFileSync } from "node:fs";
import { catalogs, fileOf, textOf } from "./catalogs";

mkdirSync(new URL("../src/data/", import.meta.url), { recursive: true });
for (const [example, catalog] of Object.entries(catalogs)) {
  writeFileSync(fileOf(example), textOf(catalog));
  console.log(example, catalog.manifests.map((manifest) => manifest.name).join(", "));
}
