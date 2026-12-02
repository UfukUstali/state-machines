// The real viewer on a real deployment of the coffee example, with made-up
// orders that reset every hour. Sending is on, so anyone can move any row: it's a demo.
import { MachinesViewer } from "@viewer/index";
import { anyApi } from "convex/server";
import { playgroundClient as client } from "./backend";

const { overview, counts, rows, row, send, create } = anyApi.viewer;

export function Playground() {
  return (
    <div className="playground">
      <p className="playground-note">
        A little coffee shop on a real Convex deployment, with made-up orders that reset every hour. Open an order and click an arrow to send its event: add
        shots, start it, or cancel it. A fifth shot is refused by its guard. The timers are real: leave an order alone for 2 minutes and it's refunded.
      </p>
      {client ? <MachinesViewer client={client} functions={{ overview, counts, rows, row, send, create }} config={{ settings: { theme: "dark" } }} /> : <p className="playground-note">The playground's backend isn't set up yet.</p>}
    </div>
  );
}
