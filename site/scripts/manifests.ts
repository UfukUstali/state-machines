// Writes src/data/tea.json: the tea example's machines, as its catalog sees
// them (rules, descriptions, and the states' data read off the schema), and
// src/data/tea-limits.json: the numbers its code uses that the rules don't
// carry, such as the sugar limit its guard checks. The site draws every
// diagram and the page 5 board from these, so they're the real rules, not copies.
// Also writes src/data/examples.json: the machines the Examples pages show
// (src/examples/scenarios.ts), by example app.
//   npx tsx site/scripts/manifests.ts   (from the repo root)
import { mkdirSync, writeFileSync } from "node:fs";
import { machines as business } from "../../examples/business/convex/machines";
import { machines as coordination } from "../../examples/coordination/convex/machines";
import { machines } from "../../examples/tea/convex/machines";
import { MAX_SUGARS } from "../../examples/tea/convex/order";
import { scenarios } from "../src/examples/scenarios";

const out = new URL("../src/data/", import.meta.url);
mkdirSync(out, { recursive: true });
writeFileSync(new URL("tea.json", out), JSON.stringify(machines.manifests, null, 2) + "\n");
writeFileSync(new URL("tea-limits.json", out), JSON.stringify({ maxSugars: MAX_SUGARS }, null, 2) + "\n");
console.log("tea", machines.manifests.map((manifest) => manifest.name).join(", "));

const apps = { tea: machines, business, coordination };
const shown = new Set(scenarios.flatMap((scenario) => scenario.machines.map((name) => `${scenario.app}/${name}`)));
const all = Object.fromEntries(Object.entries(apps).map(([app, catalog]) => [app, catalog.manifests.filter((manifest) => shown.has(`${app}/${manifest.name}`))]));
writeFileSync(new URL("examples.json", out), JSON.stringify(all) + "\n");
for (const [app, manifests] of Object.entries(all)) console.log(app, manifests.map((manifest) => manifest.name).join(", "));
