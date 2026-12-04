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
      <p className="playground-note">
        A little tea shop on a real Convex deployment, with made-up orders that reset every hour. Open an order and click an arrow to send its event: add
        sugar, start it, or cancel it. A fifth sugar is refused by its guard. The timers are real: leave an order alone for 2 minutes and it's refunded.
        The buttons below place orders, move them along, skip a wait, and clear them away.
      </p>
      {client ? (
        <>
          <PlaygroundControls />
          <MachinesViewer client={client} functions={{ getOverview, countRowsByState, listRows, findRow, sendEvent, createRow }} config={{ settings: { theme: "dark" } }} />
        </>
      ) : (
        <p className="playground-note">The playground's backend isn't set up yet.</p>
      )}
    </div>
  );
}
