// The layout must not get more tangled. For every machine in the three examples, both ways round, the
// counts in layout.baseline.json are the most it may have of what makes a drawing confusing: arrows
// crossing, arrows behind boxes, arrows on one line, and doors with another arrow under them (see
// measure.ts). Fewer is fine: rewrite the file with `UPDATE_LAYOUT_BASELINE=1 npm test`.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import business from "../../../prototypes/machine-viz/data/business.manifests.json";
import coordination from "../../../prototypes/machine-viz/data/coordination.manifests.json";
import letsBuildIt from "../../../prototypes/machine-viz/data/lets-build-it.manifests.json";
import { layout } from "./layout";
import { measure, type Score } from "./measure";
import type { Manifest } from "./types";

const FILE = new URL("./layout.baseline.json", import.meta.url);
const GUARDED = ["crossings", "throughBoxes", "overlaps", "doorHits"] as const;
const examples = { business, coordination, "lets-build-it": letsBuildIt } as unknown as Record<string, Manifest[]>;
const machines = Object.entries(examples).flatMap(([example, list]) => list.map((m) => ({ key: `${example}/${m.name}`, m })));
const baseline: Record<string, Record<string, Score>> = JSON.parse(readFileSync(FILE, "utf8"));

describe("layout", () => {
  const now: Record<string, Record<string, Score>> = {};
  for (const { key, m } of machines)
    for (const dir of ["horizontal", "vertical"] as const)
      test(`${key} ${dir} is no more tangled than it was`, () => {
        const { width, height, ...score } = measure(m, dir);
        (now[key] ??= {})[dir] = score;
        if (process.env.UPDATE_LAYOUT_BASELINE) return;
        const was = baseline[key]?.[dir];
        expect(was, `no baseline for ${key} ${dir}: run UPDATE_LAYOUT_BASELINE=1 npm test`).toBeDefined();
        for (const name of GUARDED) expect(score[name], `${name} (${width}x${height})`).toBeLessThanOrEqual(was[name]);
      });

  test("the happy path is a straight line, both ways round", () => {
    for (const { m } of machines)
      for (const dir of ["horizontal", "vertical"] as const) {
        const lay = layout(m, {}, undefined, dir);
        for (const edge of lay.edges.filter((item) => item.spine && item.from !== "start")) {
          const across = dir === "horizontal" ? edge.poly.map((p) => p.y) : edge.poly.map((p) => p.x);
          expect(Math.max(...across) - Math.min(...across), `${m.name} ${edge.id}`).toBeLessThan(0.5);
        }
      }
  });

  test.runIf(process.env.UPDATE_LAYOUT_BASELINE)("writes the baseline", () => {
    writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
  });
});
