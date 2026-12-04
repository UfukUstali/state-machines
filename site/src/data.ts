// The machines the site draws, from the tea example's catalog (scripts/manifests.ts).
import type { Manifest } from "@viewer/types";
import tea from "./data/tea.json";

export const manifests = tea as unknown as Manifest[];
export const machine = (name: string, set: Manifest[] = manifests) => {
  const found = set.find((each) => each.name === name);
  if (!found) throw new Error(`No machine "${name}"`);
  return found;
};
