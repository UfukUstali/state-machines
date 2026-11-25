// The picture beside the tour: the real viewer, drawing the version machine as
// far as the tour has got. Each step's picture is the real rules, cut down to
// what the step has introduced.
import { stateDiagram } from "@lib/mermaid";
import { useState } from "react";
import { Diagram } from "@viewer/Diagram";
import { Mini } from "@viewer/Mini";
import { useSettings, WithSettings, type Settings } from "@viewer/settings";
import type { Manifest } from "@viewer/types";
import { machine } from "../data";
import { Link } from "../router";

const version = machine("version");
const project = machine("project");
const both = [project, version];
/** Just the states: no arrows, no timers. Nothing can move yet. */
const statesOnly: Manifest = { ...version, transitions: [], states: version.states.map((state) => ({ ...state, timers: [] })) };

/** The diagram with some states open to start with; clicks pin and unpin as usual. */
function Drawn({ manifest, all, open = [] }: { manifest: Manifest; all: Manifest[]; open?: string[] }) {
  const [pins, setPins] = useState(open);
  return <Diagram manifest={manifest} all={all} pinned={pins} onPin={setPins} />;
}

type Scene = { title: string; caption: string; body: React.ReactNode; settings?: Partial<Settings> };

export function scene(step: number): Scene {
  switch (step) {
    case 1:
      return {
        title: "Version",
        caption: "Just the states, each with only its own data. No arrows yet: nothing can move.",
        body: <Drawn key="1" manifest={statesOnly} all={[statesOnly]} />,
        settings: { detail: "detailed" },
      };
    case 2:
      return {
        title: "Version",
        caption: "The rules add the arrows: four ways out of Building, a guarded loop to try the next model, and the 20-second watchdog. Hover a state or an arrow.",
        body: <Drawn key="2" manifest={version} all={both} open={["building"]} />,
      };
    case 3:
      return {
        title: "Project",
        caption: "The project's BUILD creates a version, and the version tells it how the build went. Open a state to see its ways out.",
        body: <Drawn key="3" manifest={project} all={both} open={["noApp"]} />,
        settings: { direction: "vertical" },
      };
    case 4:
      return {
        title: "Version",
        caption: "Building is where a step happens. Each arrow out of it is an event someone can send, and inspect says which ones you can send right now.",
        body: (
          <>
            <Drawn key="4" manifest={version} all={both} open={["building"]} />
            <Link className="stage-try" href="/playground">
              Try it on a real deployment →
            </Link>
          </>
        ),
      };
    case 5:
      return {
        title: "stateDiagram(version)",
        caption: "The same rules as Mermaid, for a README or a PR. It's drawn from the rules, so it can't drift from the code.",
        body: <pre className="stage-code">{stateDiagram(version as never, both as never)}</pre>,
      };
    case 6:
      return {
        title: "Version",
        caption: version.description ?? "",
        body: <Drawn key="6" manifest={version} all={both} open={["building", "timedOut"]} />,
      };
    default:
      return {
        title: "The viewer's overview",
        caption: "One card per table, with live counts on each state. Click through to its rows, and to one row's state and history.",
        body: (
          <div className="stage-cards">
            {both.map((each) => (
              <div key={each.name} className="mv-panel mv-tile">
                <strong>{each.name === "project" ? "Projects" : "Versions"}</strong>
                <Mini manifest={each} names />
              </div>
            ))}
            <Link className="stage-try" href="/playground">
              Open it on a real deployment →
            </Link>
          </div>
        ),
      };
  }
}

export function Stage({ step }: { step: number }) {
  const { title, caption, body, settings } = scene(step);
  // The site's theme, as this nested settings box would otherwise follow the system.
  const { theme } = useSettings().settings;
  return (
    <div className="stage mv-panel">
      <div className="stage-head">
        <strong>{title}</strong>
      </div>
      {/* Left to right: the version fans out into four endings, which stack down a tall, narrow panel. */}
      <WithSettings key={step} defaults={{ theme, direction: "horizontal", ...settings }}>
        <div className="stage-body">{body}</div>
      </WithSettings>
      <p className="stage-caption">{caption}</p>
    </div>
  );
}
