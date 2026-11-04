// The prototype shell: every folder in src/directions is one design
// direction, found by glob so directions can be added without touching this
// file. Hash routes: #/<direction>?scenario=<id>. Folders are named
// "<order>-<name>". Each loads lazily, so one direction with a broken file
// doesn't take the others down while they're being built side by side.
import { lazy, StrictMode, Suspense, useEffect, useState, type ComponentType } from "react";
import { createRoot } from "react-dom/client";
import { scenarioById, scenarios } from "./model/scenarios";
import type { Scenario } from "./model/types";
import "./shell.css";

type DirectionModule = { default: ComponentType<{ scenario: Scenario }> };
const modules = import.meta.glob<DirectionModule>("./directions/*/index.tsx");
const directions = Object.entries(modules)
  .map(([path, load]) => {
    const id = path.split("/")[2];
    const title = id.replace(/^\d+-/, "").replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase());
    return { id, meta: { title }, default: lazy(load) };
  })
  .sort((a, b) => a.id.localeCompare(b.id, undefined, { numeric: true }));

function readHash() {
  const [path, query] = location.hash.replace(/^#\/?/, "").split("?");
  const params = new URLSearchParams(query);
  return { direction: path || directions[0]?.id, scenario: params.get("scenario") };
}

function App() {
  const [route, setRoute] = useState(readHash);
  useEffect(() => {
    const onHash = () => setRoute(readHash());
    addEventListener("hashchange", onHash);
    return () => removeEventListener("hashchange", onHash);
  }, []);
  const scenario = scenarioById(route.scenario);
  const direction = directions.find((d) => d.id === route.direction) ?? directions[0];
  const go = (dir: string, sc: string) => (location.hash = `#/${dir}?scenario=${sc}`);
  // ?bare hides the shell's bar, for screenshots of one direction.
  const bare = new URLSearchParams(location.hash.split("?")[1]).has("bare");
  if (!direction) return <p>No directions yet.</p>;
  const View = direction.default;
  return (
    <div className="shell">
      {!bare && (
        <nav className="shell-bar">
          {directions.map((d) => (
            <button key={d.id} className={d.id === direction.id ? "on" : ""} onClick={() => go(d.id, scenario.id)}>
              {d.meta.title}
            </button>
          ))}
          <select value={scenario.id} onChange={(e) => go(direction.id, e.target.value)}>
            {scenarios.map((s) => (
              <option key={s.id} value={s.id}>{s.title}</option>
            ))}
          </select>
        </nav>
      )}
      <main className="shell-main">
        <Suspense fallback={null}>
          <View key={`${direction.id}-${scenario.id}`} scenario={scenario} />
        </Suspense>
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
