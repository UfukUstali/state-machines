// Every machine the site draws, from the example apps' catalogs (scripts/manifests.ts).
import type { Manifest } from "@viewer/types";
import business from "./data/business.json";
import coordination from "./data/coordination.json";
import letsBuildIt from "./data/letsBuildIt.json";

export const examples = {
  letsBuildIt: letsBuildIt as unknown as Manifest[],
  business: business as unknown as Manifest[],
  coordination: coordination as unknown as Manifest[],
};
export const machine = (name: string, set: Manifest[] = examples.letsBuildIt) => {
  const found = set.find((each) => each.name === name);
  if (!found) throw new Error(`No machine "${name}"`);
  return found;
};
