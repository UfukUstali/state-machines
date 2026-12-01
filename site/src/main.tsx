import { WithSettings } from "@viewer/settings";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ChalkDefs, Tray } from "./Chalk";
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
        <span className="pkg-scope">@convex-dev/</span>
        <span className="pkg-name">state-machines</span>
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

  const isPlayground = path === "/playground";
  return (
    <WithSettings defaults={{ theme: "dark" }} persist={false}>
      <div className={`site ${isPlayground ? "site-playground" : "site-board"}`}>
        <ChalkDefs />
        {isPlayground ? (
          <div className="board-surface board-surface-full">
            <Header path={path} />
            <Playground />
          </div>
        ) : (
          <div className="board-shell">
            <div className="board-surface">
              <Header path={path} />
              {path in pages ? <Reference path={path} /> : <Guide path={path} />}
            </div>
            <Tray />
          </div>
        )}
      </div>
    </WithSettings>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
