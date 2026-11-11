// How tidy a laid-out machine is, in numbers: what the eye trips over when a
// drawing is confusing. Used by layout.test.ts to keep the layout from getting
// worse, and by scripts/measure.ts to compare layouts across real machines.
//
// It measures the whole drawing, every arrow at once (as Detailed draws them),
// and the doors as if each state in turn held the token.
//
// - crossings: points where two arrows cross.
// - throughBoxes: an arrow passing behind a state's box (its own included, past its port).
// - overlaps: two arrows running along one line (closer than 4px) for 8px or more, read as one.
// - tight: two arrows running side by side, 4 to 10px apart, for 40px or more: hard to tell apart.
// - doorHits: a door pill with another arrow running under it, or on a box or another door.
// - unnamed: an arrow with nowhere along it for its name that's clear of boxes and other arrows.
import { DOOR_H, layout, placeDoors, type Direction } from "./layout";
import { hitsRect, inset, rectsMeet, segs, tangles, textW, type Tangles } from "./tangles";
import type { Manifest } from "./types";
import { human } from "./words";

export type Score = Tangles & { doorHits: number };

/** The token's box on a row page: wider and taller, for two lines of its data. */
export const TOKEN_EXTRA = { h: 38, w: 208 };

/**
 * Doors, with the token on each state in turn (its box grown as a row page grows it): each door pill that
 * has another arrow under it, sits on a box, or covers another door.
 */
export function measureDoors(m: Manifest, dir: Direction, path?: string[]) {
  let hits = 0;
  for (const state of m.states) {
    const lay = layout(m, { [state.kind]: TOKEN_EXTRA }, path, dir);
    const events = [...new Set(m.transitions.filter((item) => item.from === state.kind).map((item) => item.event))];
    const specs = events.flatMap((event) => {
      const first = m.transitions.find((item) => item.from === state.kind && item.event === event)!;
      const edge = lay.byId[`${state.kind}>${first.to ?? state.kind}`];
      return edge ? [{ key: event, edge, w: Math.round(36 + textW(human(event))) }] : [];
    });
    const at = placeDoors(lay, state.kind, specs);
    const pills = specs.map((spec) => ({ spec, rect: { l: at[spec.key].x - spec.w / 2, t: at[spec.key].y - DOOR_H / 2, r: at[spec.key].x + spec.w / 2, b: at[spec.key].y + DOOR_H / 2 } }));
    for (const [i, { spec, rect }] of pills.entries()) {
      const inner = inset(rect, 1);
      const under = lay.edges.filter((edge) => edge !== spec.edge && segs(edge.poly).some((seg) => hitsRect(seg, inner)));
      const onBox = lay.kinds.some((kind) => rectsMeet(inner, { l: lay.boxes[kind].x, t: lay.boxes[kind].y, r: lay.boxes[kind].x + lay.boxes[kind].w, b: lay.boxes[kind].y + lay.boxes[kind].h }));
      const onDoor = pills.some((other, j) => j !== i && rectsMeet(inner, other.rect));
      hits += under.length + Number(onBox) + Number(onDoor);
    }
  }
  return hits;
}

/** Every count for one machine in one direction, at rest (no token) plus the doors. */
export function measure(m: Manifest, dir: Direction, path?: string[]): Score & { width: number; height: number } {
  const lay = layout(m, {}, path, dir);
  return { ...tangles(lay), doorHits: measureDoors(m, dir, path), width: Math.round(lay.width), height: Math.round(lay.height) };
}
