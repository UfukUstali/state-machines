// The real viewer on a real deployment of the Let's Build It example, with made-up
// data that resets every hour. Sending is on, so anyone can move any row: it's a demo.
import { MachinesViewer } from "@viewer/index";
import { ConvexReactClient } from "convex/react";
import { anyApi } from "convex/server";

const url = import.meta.env.VITE_PLAYGROUND_URL as string | undefined;
const client = url ? new ConvexReactClient(url) : null;
const { overview, counts, rows, row, send, create } = anyApi.viewer;

export function Playground() {
  return (
    <div className="playground">
      <p className="playground-note">
        Let's Build It on a real Convex deployment, with made-up data that resets every hour. Open a project and click Build on its arrow to send it, then open
        the version it made and send it events. Some kids are out of credits, so their Build is refused by its guard. The watchdog is real: leave a build alone
        for 20 seconds and it times out.
      </p>
      {client ? <MachinesViewer client={client} functions={{ overview, counts, rows, row, send, create }} config={{ settings: { theme: "light" } }} /> : <p className="playground-note">The playground's backend isn't set up yet.</p>}
    </div>
  );
}
