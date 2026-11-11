// Counts what makes a drawing hard to read (crossings, arrows behind boxes or doors, arrows on one line),
// for every machine in some manifest files, both ways round. See src/viewer/measure.ts.
//
//   npx tsx scripts/measure.ts ../prototypes/machine-viz/data/*.manifests.json [more.json] [--json]
//
// A file is a list of manifests, or a viewer `overview` result (its `machines`).
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { measure } from "../src/viewer/measure";
import type { Manifest } from "../src/viewer/types";

const args = process.argv.slice(2);
const json = args.includes("--json");
const rows: Record<string, ReturnType<typeof measure>> = {};
for (const file of args.filter((arg) => !arg.startsWith("--"))) {
  const data = JSON.parse(readFileSync(file, "utf8"));
  const list: Manifest[] = Array.isArray(data) ? data : (data.value ?? data).machines;
  const group = basename(file).replace(/\.(manifests\.)?json$/, "");
  for (const m of list) for (const dir of ["horizontal", "vertical"] as const) rows[`${group}/${m.name} ${dir[0].toUpperCase()}`] = measure(m, dir);
}
if (json) console.log(JSON.stringify(rows, null, 1));
else {
  const keys = ["crossings", "throughBoxes", "overlaps", "tight", "doorHits", "unnamed"] as const;
  const total = Object.fromEntries(keys.map((key) => [key, 0])) as Record<(typeof keys)[number], number>;
  console.log(["machine".padEnd(34), ...keys.map((key) => key.padStart(12)), "size".padStart(11)].join(""));
  for (const [name, score] of Object.entries(rows)) {
    for (const key of keys) total[key] += score[key];
    console.log([name.padEnd(34), ...keys.map((key) => String(score[key]).padStart(12)), `${score.width}x${score.height}`.padStart(11)].join(""));
  }
  console.log(["total".padEnd(34), ...keys.map((key) => String(total[key]).padStart(12))].join(""));
}
