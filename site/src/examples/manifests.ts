// The shown examples' machines, from their apps' catalogs (scripts/manifests.ts writes data/examples.json).
import type { Manifest } from "@viewer/types";
import examples from "../data/examples.json";
import type { Scenario } from "./scenarios";

const byApp = examples as unknown as Record<Scenario["app"], Manifest[]>;

/** A scenario's machines, in its own order. */
export const machinesOf = (scenario: Pick<Scenario, "app" | "machines">) =>
  scenario.machines.map((name) => {
    const found = byApp[scenario.app].find((each) => each.name === name);
    if (!found) throw new Error(`No machine "${name}" in examples/${scenario.app}: run scripts/manifests.ts`);
    return found;
  });
