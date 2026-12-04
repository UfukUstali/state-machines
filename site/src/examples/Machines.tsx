// An example's live diagrams, one figure per machine, as the guide draws them. With more than one, each sits under
// a small heading naming the machine and the field it's on.
import { Figure } from "../guide/Figure";
import { machinesOf } from "./manifests";
import type { Scenario } from "./scenarios";

export function Machines({ app, names }: { app: Scenario["app"]; names: string[] }) {
  const all = machinesOf({ app, machines: names });
  return (
    <>
      {all.map((manifest, index) => (
        <div key={manifest.name} className="example-machine">
          {all.length > 1 && (
            <h2 className="example-machine-name">
              <code>{manifest.name}</code>, on <code>{`${manifest.table}.${manifest.field}`}</code>
            </h2>
          )}
          <Figure kind="machine" manifest={manifest} all={all} hint={index === 0} />
        </div>
      ))}
    </>
  );
}
