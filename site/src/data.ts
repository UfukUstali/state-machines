// The machines the site draws, from the coffee example's catalog (scripts/manifests.ts).
import type { Manifest } from "@viewer/types";
import coffee from "./data/coffee.json";
import limits from "./data/coffee-limits.json";

export const manifests = coffee as unknown as Manifest[];
/** Numbers from the example's code that the rules don't carry: the shot limit its guard checks. */
export const coffeeLimits: { maxShots: number } = limits;
export const machine = (name: string, set: Manifest[] = manifests) => {
  const found = set.find((each) => each.name === name);
  if (!found) throw new Error(`No machine "${name}"`);
  return found;
};
