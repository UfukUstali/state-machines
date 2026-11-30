import { WithSettings } from "@viewer/settings";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ChalkDefs, Ghosts, Tray } from "./Chalk";
import { Guide } from "./guide/Guide";
import { guideByPath } from "./guide/pages";
import { Playground } from "./Playground";
import { Reference, pages } from "./Reference";
import { Link, applyLegacyRedirect, usePath } from "./router";
import "./site.css";

function Header({ path }: { path: string }) {
  const isGuide = path === "/" || path in guideByPath;
  const isReference = path in pages;
  return (
    <header className="site-head">
      <Link href="/" className="site-name">
        State machines<span className="site-name-for"> for Convex</span>
      </Link>
      <nav aria-label="Primary">
        <Link href="/" className={isGuide ? "here" : undefined}>
          Guide
        </Link>
        <Link href="/playground" className={path === "/playground" ? "here" : undefined}>
          Playground
        </Link>
        <Link href="/api" className={isReference ? "here" : undefined}>
          Reference
        </Link>
      </nav>
      <span className="site-early">Early preview, not released yet</span>
    </header>
  );
}

function App() {
  const path = usePath();
  useEffect(() => {
    const sync = () => {
      applyLegacyRedirect();
    };
    sync();
    addEventListener("hashchange", sync);
    return () => removeEventListener("hashchange", sync);
  }, [path]);

  useEffect(() => {
    if (path === "/playground") {
      document.title = "Playground · State machines for Convex";
    } else if (path in pages) {
      document.title = `${pages[path].title} · State machines for Convex`;
    } else {
      const guide = guideByPath[path];
      document.title = guide && guide.number > 1 ? `${guide.number}. ${guide.title} · State machines for Convex` : "State machines for Convex";
    }
  }, [path]);

  return (
    <WithSettings defaults={{ theme: "dark" }} persist={false}>
      <div className="site">
        <ChalkDefs />
        {path !== "/playground" && <Ghosts />}
        <Header path={path} />
        {path === "/playground" ? <Playground /> : path in pages ? <Reference path={path} /> : <Guide path={path} />}
        {path !== "/playground" && <Tray />}
      </div>
    </WithSettings>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
