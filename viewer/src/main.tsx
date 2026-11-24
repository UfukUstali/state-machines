// The dev entry: the viewer pointed at the Let's Build It example's local
// backend (examples/lets-build-it, `npm run dev`, port 3300) and its
// `viewer:*` functions. Nothing here is the example's UI: an app of your own
// changes the URL and, if its functions live elsewhere, the references.
//
//   http://localhost:5191/            the example, live
//   http://localhost:5191/#/static/kyc   rules only, no backend: a big machine from the coordination example
//   http://localhost:5191/#/fixture/postEmail?s=sent,failed   a fixture's machine (src/viewer/fixtures, or any the layout tests draw), the states pinned by clicking them
//   http://localhost:5191/#/fixture-mini/postEmail   the same machine as a home page card draws it small
import { ConvexReactClient } from "convex/react";
import { anyApi } from "convex/server";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import business from "../../prototypes/machine-viz/data/business.manifests.json";
import coordination from "../../prototypes/machine-viz/data/coordination.manifests.json";
import letsBuildIt from "../../prototypes/machine-viz/data/lets-build-it.manifests.json";
import blog from "./viewer/fixtures/blog.manifests.json";
import liveSession from "./viewer/fixtures/liveSession.manifests.json";
import { MachineRules, MachinesViewer } from "./viewer";
import { Diagram, Legend } from "./viewer/Diagram";
import { Mini } from "./viewer/Mini";
import { Split } from "./viewer/Split";
import { SettingsMenu, WithSettings } from "./viewer/settings";
import { human } from "./viewer/words";
import type { Manifest } from "./viewer/types";

const client = new ConvexReactClient((import.meta.env.VITE_CONVEX_URL as string | undefined) ?? "http://127.0.0.1:3300");
const { overview, counts, rows, row, send, create } = anyApi.viewer;

function App() {
  const [hash, setHash] = useState(window.location.hash);
  useEffect(() => {
    const changed = () => setHash(window.location.hash);
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  // #/static shows every machine in the saved manifests, #/static/<name> one of them.
  const fixed = hash.match(/^#\/static(?:\/(\w+))?/);
  // #/fixture/<name>?s=<kind>,<kind>: a fixture's machine as a type's page draws it, pinning states as that does.
  // #/fixture-split/<name>: the same beside a long side panel, as a type's page lays it out.
  // #/fixture-mini/<name>: the small named drawing a home page card shows.
  const fixture = hash.match(/^#\/fixture(-split|-mini)?\/(\w+)(?:\?s=([\w,]+))?/);
  // Every machine the layout tests draw, so a change to the layout can be looked at on each.
  const manifest = fixture && ([...blog, ...liveSession, ...business, ...coordination, ...letsBuildIt] as unknown as Manifest[]).find((item) => item.name === fixture[2]);
  if (fixture && manifest && fixture[1] === "-mini") {
    return (
      <WithSettings>
        <div className="mv-page home">
          <div className="mv-tiles">
            <section className="mv-panel mv-tile">
              <Mini manifest={manifest} names hrefOf={(kind) => `#/fixture/${manifest.name}?s=${kind}`} />
            </section>
          </div>
        </div>
      </WithSettings>
    );
  }
  if (fixture && manifest) {
    const route = `#/fixture${fixture[1] ?? ""}/${manifest.name}`;
    const panel = (
      <section className="mv-panel">
        <header className="mv-panel-head">
          <h2>{human(manifest.name)}</h2>
          <Legend />
          <SettingsMenu />
        </header>
        <Diagram manifest={manifest} all={[manifest]} pinned={fixture[3]?.split(",") ?? []} onPin={(kinds) => (window.location.hash = `${route}${kinds.length ? `?s=${kinds.join(",")}` : ""}`)} />
      </section>
    );
    return (
      <WithSettings>
        {fixture[1] ? (
          <Split
            main={panel}
            side={
              <aside className="mv-side">
                <div className="mv-side-head">
                  <h2>Rows</h2>
                </div>
                {Array.from({ length: 40 }, (_, index) => (
                  <p key={index} style={{ padding: "6px 8px", margin: 0 }}>
                    Row {index + 1}
                  </p>
                ))}
              </aside>
            }
          />
        ) : (
          <div className="mv-page">{panel}</div>
        )}
      </WithSettings>
    );
  }
  if (fixed) return <MachineRules manifests={(coordination as unknown as Manifest[]).filter((manifest) => !fixed[1] || manifest.name === fixed[1])} />;
  return <MachinesViewer client={client} functions={{ overview, counts, rows, row, send, create }} />;
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
