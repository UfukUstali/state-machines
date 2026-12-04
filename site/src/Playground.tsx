// The real viewer on a real deployment of the tea example, with made-up
// orders that reset every hour. Sending is on, so anyone can move any row: it's a demo.
// The buttons above it (PlaygroundControls) call the example's playground functions.
import { MachinesViewer } from "@viewer/index";
import { anyApi } from "convex/server";
import { playgroundClient as client } from "./backend";
import { PlaygroundControls } from "./PlaygroundControls";

const { getOverview, countRowsByState, listRows, findRow, sendEvent, createRow } = anyApi.viewer;

export function Playground() {
  return (
    <div className="playground">
      {client ? (
        <>
          <PlaygroundControls />
          <MachinesViewer client={client} functions={{ getOverview, countRowsByState, listRows, findRow, sendEvent, createRow }} config={{ settings: { theme: "dark" } }} />
        </>
      ) : (
        <p className="playground-missing">The playground's backend isn't set up yet.</p>
      )}
    </div>
  );
}
