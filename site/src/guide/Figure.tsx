// Inline figures for the step-by-step guide: the real viewer drawing the real
// rules from the Let's Build It example, plus its generated Mermaid output.
import { stateDiagram } from "@lib/mermaid";
import { Diagram } from "@viewer/Diagram";
import { Mini } from "@viewer/Mini";
import { WithSettings, type Settings } from "@viewer/settings";
import type { Manifest } from "@viewer/types";
import { useEffect, useState, type ReactNode } from "react";
import { ChalkFrame } from "../Chalk";
import { machine } from "../data";
import { Link } from "../router";
import { PlayBoard } from "./PlayBoard";

const version = machine("version");
const project = machine("project");
const both = [project, version];
const statesOnly: Manifest = {
  ...version,
  transitions: [],
  states: version.states.map((state) => ({ ...state, timers: [] })),
};

function useNarrow() {
  const [narrow, setNarrow] = useState(() => (typeof matchMedia === "function" ? matchMedia("(max-width: 720px)").matches : false));
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const media = matchMedia("(max-width: 720px)");
    const update = () => setNarrow(media.matches);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return narrow;
}

function Drawn({ manifest, all, open = [] }: { manifest: Manifest; all: Manifest[]; open?: string[] }) {
  const [pins, setPins] = useState(open);
  return <Diagram manifest={manifest} all={all} pinned={pins} onPin={setPins} maxGrow={1.15} />;
}

export type FigureKind = "overview" | "states" | "rules" | "project" | "calling" | "mermaid" | "descriptions" | "viewer";

type Scene = {
  title: string;
  hint?: string;
  caption: string;
  body: ReactNode;
  settings?: Partial<Settings>;
  /** Keeps its state when the screen crosses the narrow breakpoint, instead of redrawing for it. */
  steady?: boolean;
};

function sceneFor(kind: FigureKind, narrow: boolean): Scene {
  switch (kind) {
    case "overview":
      return {
        title: "Version statechart (Let's Build It)",
        hint: "Hover or click any state",
        caption: "Drawn directly from the version machine's rules. Click a state to read its plain-English description, its data fields, and the events it accepts.",
        body: <Drawn key="overview" manifest={version} all={both} />,
        settings: { direction: "horizontal" },
      };
    case "states":
      return {
        title: "Version states",
        hint: "Detailed view",
        caption: "Each state is a union member in schema.ts carrying only its own fields. No arrows yet, so nothing can move.",
        body: <Drawn key="states" manifest={statesOnly} all={[statesOnly]} />,
        settings: { detail: "detailed", direction: narrow ? "vertical" : "horizontal" },
      };
    case "rules":
      return {
        title: "Version rules",
        hint: "Hover or click a state or arrow",
        caption: "The rules add the four ways out of building, the guarded TRY_FALLBACK loop, and the 20-second TIMED_OUT watchdog.",
        body: <Drawn key="rules" manifest={version} all={both} open={["building"]} />,
        settings: { direction: "horizontal" },
      };
    case "project":
      return {
        title: "Project statechart",
        hint: "Click a state to inspect its transitions",
        caption: "A project's BUILD creates a version row, and the version sends BUILD_SUCCEEDED or BUILD_FAILED back when it finishes.",
        body: <Drawn key="project" manifest={project} all={both} open={["noApp"]} />,
        settings: { direction: "vertical" },
      };
    case "calling":
      return {
        title: "Version transitions from building",
        hint: "Tap an arrow to send it",
        caption: "Each arrow out of building is an event a caller, server, or timer can send. inspect checks the same rules without writing.",
        steady: true,
        body: (
          <>
            <PlayBoard />
            <div className="doc-figure-bar">
              <Link className="doc-figure-link" href="/playground">
                Try it on a live deployment →
              </Link>
            </div>
          </>
        ),
      };
    case "mermaid":
      return {
        title: "stateDiagram(version)",
        caption: "Generated from machines.manifests. Commit it to a README or check it in CI so PRs show the statechart change alongside the code.",
        body: <pre className="doc-figure-code">{stateDiagram(version as never, both as never)}</pre>,
      };
    case "descriptions":
      return {
        title: "Version with descriptions open",
        hint: "Click any state to pin or unpin",
        caption: version.description ?? "Each state, transition, and timer carries its own plain-English sentence.",
        body: <Drawn key="descriptions" manifest={version} all={both} open={["building", "timedOut"]} />,
        settings: { direction: "horizontal" },
      };
    case "viewer":
      return {
        title: "Admin viewer overview",
        caption: "One card per table with live state counts. Click through to the rows in any state, and to one row's timers, history, parent, and children.",
        body: (
          <div className="doc-figure-cards">
            {both.map((each) => (
              <div key={each.name} className="mv-panel mv-tile">
                <strong>{each.name === "project" ? "Projects" : "Versions"}</strong>
                <Mini manifest={each} names />
              </div>
            ))}
            <div className="doc-figure-bar">
              <Link className="doc-figure-link" href="/playground">
                Open the live playground →
              </Link>
            </div>
          </div>
        ),
      };
  }
}

export function Figure({ kind }: { kind: FigureKind }) {
  const narrow = useNarrow();
  const { title, hint, caption, body, settings, steady } = sceneFor(kind, narrow);
  return (
    <figure className="doc-figure mv-panel chalk-boxed">
      <ChalkFrame />
      <div className="doc-figure-head">
        <strong>{title}</strong>
        {hint && <span className="doc-figure-hint">{hint}</span>}
      </div>
      <WithSettings key={steady ? kind : `${kind}-${narrow ? "narrow" : "wide"}`} defaults={{ theme: "dark", direction: "horizontal", ...settings }} persist={false}>
        <div className="doc-figure-body">{body}</div>
      </WithSettings>
      <figcaption className="doc-figure-caption">{caption}</figcaption>
    </figure>
  );
}
