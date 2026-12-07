// The Examples pages against the repo: each shown example's machines, words and files are where it says, its page
// is as the script writes it, and every link to GitHub points at something this repo has.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { machinesOf } from "../src/examples/manifests";
import { BRANCH, GITHUB, scenarios } from "../src/examples/scenarios";
import { inRepo, pageOf, readSource } from "./exampleSource";

const repo = new URL("../../", import.meta.url);
const pages = new URL("../src/examples/pages/", import.meta.url);
const read = (folder: URL) => readdirSync(folder).map((name) => readFileSync(new URL(name, folder), "utf8"));
/** Every GitHub address the example pages and the Reference link to, folder or file. */
const linkPattern = new RegExp(`https://github\\.com/convex/state-machines/(tree|blob)/${BRANCH}/([^)"'\\s\`]+)`, "g");
const addresses = [...read(pages), ...read(new URL("../src/reference/", import.meta.url))].flatMap((text) =>
  [...text.matchAll(linkPattern)].map(([, kind, path]) => ({ kind, path })),
);

describe("the examples the site shows", () => {
  it.each(scenarios)("$id: its machines are in the catalog's manifests and defined in its folder", (scenario) => {
    expect(machinesOf(scenario).map((manifest) => manifest.name)).toEqual(scenario.machines);
    expect(readSource(scenario).rules.map((rules) => rules.machine)).toEqual(scenario.machines);
  });

  it.each(scenarios)("$id: its README has its words, and every file it lists exists", (scenario) => {
    const source = readSource(scenario);
    expect(source.description.length).toBeGreaterThan(0);
    expect(source.shows.length).toBeGreaterThan(1);
    expect(source.files.length).toBeGreaterThan(1);
    for (const path of source.files.flatMap((file) => file.paths)) expect(inRepo(path), path).toBe(true);
  });

  it.each(scenarios)("$id: its page is as scripts/examples.ts writes it", (scenario) => {
    expect(readFileSync(new URL(`${scenario.id}.mdx`, pages), "utf8")).toBe(pageOf(scenario));
  });

  it("has a page for each, and none for another", () => {
    expect(readdirSync(pages).sort()).toEqual(scenarios.map((scenario) => `${scenario.id}.mdx`).sort());
  });

  it("links to GitHub only where this repo has the file or folder", () => {
    expect(addresses.length).toBeGreaterThan(30);
    // The gallery's link to the examples folder too.
    for (const { kind, path } of [...addresses, { kind: "tree", path: "examples" }]) {
      const at = statSync(new URL(path, repo), { throwIfNoEntry: false });
      expect(at?.[kind === "tree" ? "isDirectory" : "isFile"](), `${GITHUB}/${kind}/${BRANCH}/${path}`).toBe(true);
    }
  });
});
