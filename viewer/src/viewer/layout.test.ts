// The layout must not get more tangled. For every machine in the three examples (and fixtures/, real
// apps' machines that showed a layout bug), both ways round, the
// counts in layout.baseline.json are the most it may have of what makes a drawing confusing: arrows
// crossing, arrows behind boxes, arrows on one line, and doors with another arrow under them (see
// measure.ts). Fewer is fine: rewrite the file with `UPDATE_LAYOUT_BASELINE=1 npm test`.
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import business from "../../../prototypes/machine-viz/data/business.manifests.json";
import coordination from "../../../prototypes/machine-viz/data/coordination.manifests.json";
import letsBuildIt from "../../../prototypes/machine-viz/data/lets-build-it.manifests.json";
import blog from "./fixtures/blog.manifests.json";
import { layout } from "./layout";
import { measure, type Score } from "./measure";
import type { Manifest } from "./types";

const FILE = new URL("./layout.baseline.json", import.meta.url);
const GUARDED = ["crossings", "throughBoxes", "overlaps", "doorHits"] as const;
const examples = { business, coordination, "lets-build-it": letsBuildIt, blog } as unknown as Record<string, Manifest[]>;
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

  // The blog's Failed is a hub whose arrows out go round the far side, and Mark sent once went with them:
  // round the whole drawing to Sent, right beside it.
  test("a state's arrow to its neighbour in the same column is one short straight line", () => {
    for (const { m } of machines)
      for (const dir of ["horizontal", "vertical"] as const) {
        const lay = layout(m, {}, undefined, dir);
        for (const edge of lay.edges) {
          const [a, b] = [lay.boxes[edge.from], lay.boxes[edge.to]];
          if (!a || !b || edge.stay || a.col !== b.col || Math.abs(a.lane - b.lane) !== 1) continue;
          expect(edge.how, `${m.name} ${dir} ${edge.id}`).toBe("straight");
          expect(edge.poly.length, `${m.name} ${dir} ${edge.id}`).toBe(2);
        }
      }
  });

  // A picked state opens wide in place: only its box grows, not every box on the happy path beside it.
  test("a box that grows alone leaves the others in its column or lane their own width", () => {
    const m = (blog as unknown as Manifest[]).find((item) => item.name === "postEmail")!;
    for (const dir of ["horizontal", "vertical"] as const) {
      const plain = layout(m, {}, undefined, dir);
      const lay = layout(m, { contentSet: { w: 360, h: 200, alone: true } }, undefined, dir);
      expect(lay.boxes.contentSet.w, dir).toBe(360);
      for (const kind of lay.kinds.filter((kind) => kind !== "contentSet")) {
        expect(lay.boxes[kind].w, `${dir} ${kind}`).toBe(plain.boxes[kind].w);
        // Still centred where the others in its column or lane are.
        if (dir === "vertical" && lay.boxes[kind].lane === lay.boxes.contentSet.lane) expect(lay.boxes[kind].cx).toBeCloseTo(lay.boxes.contentSet.cx);
      }
    }
  });

  test.runIf(process.env.UPDATE_LAYOUT_BASELINE)("writes the baseline", () => {
    writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
  });
});
