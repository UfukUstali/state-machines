// The data files hold each example's machines as its catalog has them today.
import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { catalogs, fileOf, textOf } from "./catalogs";

test.each(Object.entries(catalogs))("src/data/%s.manifests.json is the example's catalog: run npx tsx scripts/manifests.ts", (example, catalog) => {
  const file = fileOf(example);
  expect(existsSync(file)).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(textOf(catalog));
});
