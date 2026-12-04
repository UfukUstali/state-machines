// Writes src/examples/pages/<id>.mdx, one page per example that src/examples/scenarios.ts lists: the words from
// the example app's README (a `## N. Title` section, or the whole README where it is the one example), and each
// machine's rules from its file. Edit the README or the machine, then run:
//   npx tsx site/scripts/examples.ts   (from the repo root)
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { scenarios } from "../src/examples/scenarios";
import { pageOf } from "./exampleSource";

const out = new URL("../src/examples/pages/", import.meta.url);
mkdirSync(out, { recursive: true });
for (const name of readdirSync(out)) if (name.endsWith(".mdx")) rmSync(new URL(name, out));

for (const scenario of scenarios) writeFileSync(new URL(`${scenario.id}.mdx`, out), pageOf(scenario));
console.log(scenarios.map((scenario) => scenario.id).join(", "));
