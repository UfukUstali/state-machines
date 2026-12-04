// The example apps whose machines the viewer's dev entry draws and its layout tests measure, each from its
// own catalog (convex/machines.ts), and the data file each is kept in: src/data/<example>.manifests.json.
import { machines as business } from "../../examples/business/convex/machines";
import { machines as coordination } from "../../examples/coordination/convex/machines";
import { machines as letsBuildIt } from "../../examples/lets-build-it/convex/machines";

export const catalogs = { business, coordination, "lets-build-it": letsBuildIt };

/** Where an example's data file is. */
export const fileOf = (example: string) => new URL(`../src/data/${example}.manifests.json`, import.meta.url);

/** A catalog's manifests, as its data file holds them. */
export const textOf = (catalog: { manifests: unknown }) => `${JSON.stringify(catalog.manifests, null, 2)}\n`;
