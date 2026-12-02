// The machines the site draws, from the tea example's catalog (scripts/manifests.ts).
import type { Manifest } from "@viewer/types";
import tea from "./data/tea.json";
import limits from "./data/tea-limits.json";

export const manifests = tea as unknown as Manifest[];
/** Numbers from the example's code that the rules don't carry: the sugar limit its guard checks. */
export const teaLimits: { maxSugars: number } = limits;
export const machine = (name: string, set: Manifest[] = manifests) => {
  const found = set.find((each) => each.name === name);
  if (!found) throw new Error(`No machine "${name}"`);
  return found;
};
