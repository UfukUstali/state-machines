import { WithSettings } from "@viewer/settings";
import { StrictMode, Suspense, lazy, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { ChalkDefs, Tray } from "./Chalk";
import { Guide } from "./guide/Guide";
import { guideByPath } from "./guide/pages";
import { Playground } from "./Playground";
import { scenarios } from "./examples/scenarios";
import { DocsLayout } from "./guide/DocsLayout";
import { Intro } from "./intro/Intro";
import { Reference, pages } from "./Reference";
import { Link, applyLegacyRedirect, usePath } from "./router";
import "./site.css";

// The Examples pages carry every example's rules as highlighted code, so they load on the way there.
const Examples = lazy(() => import("./examples/Examples"));
const isExamples = (path: string) => path === "/examples" || path.startsWith("/examples/");

function ConvexMark() {
  return (
    <svg className="brand-convex" width="22" height="22" viewBox="0 0 367 370" aria-hidden="true" focusable="false">
      <g transform="matrix(1,0,0,1,-129.225,-127.948)">
        <g transform="matrix(4.16667,0,0,4.16667,0,0)">
          <g transform="matrix(1,0,0,1,86.6099,107.074)">
            <path d="M0,-6.544C13.098,-7.973 25.449,-14.834 32.255,-26.287C29.037,2.033 -2.48,19.936 -28.196,8.94C-30.569,7.925 -32.605,6.254 -34.008,4.088C-39.789,-4.83 -41.69,-16.18 -38.963,-26.48C-31.158,-13.247 -15.3,-5.131 0,-6.544" fill="#f5b01a" />
          </g>
          <g transform="matrix(1,0,0,1,47.1708,74.7779)">
            <path d="M0,-2.489C-5.312,9.568 -5.545,23.695 0.971,35.316C-21.946,18.37 -21.692,-17.876 0.689,-34.65C2.754,-36.197 5.219,-37.124 7.797,-37.257C18.41,-37.805 29.19,-33.775 36.747,-26.264C21.384,-26.121 6.427,-16.446 0,-2.489" fill="#c057a5" />
          </g>
          <g transform="matrix(1,0,0,1,91.325,66.4152)">
            <path d="M0,-14.199C-7.749,-24.821 -19.884,-32.044 -33.173,-32.264C-7.482,-43.726 24.112,-25.143 27.557,2.322C27.877,4.876 27.458,7.469 26.305,9.769C21.503,19.345 12.602,26.776 2.203,29.527C9.838,15.64 8.889,-1.328 0,-14.199" fill="#f25750" />
          </g>
        </g>
      </g>
    </svg>
  );
}

function Header({ path }: { path: string }) {
  const isGuide = path === "/" || path in guideByPath;
  const isReference = path in pages || isExamples(path);
  return (
    <header className="site-head">
      <Link href="/" className="site-name" aria-label="Convex State Machines">
        <ConvexMark />
        <span>State Machines</span>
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
    } else if (isExamples(path)) {
      const scenario = scenarios.find((each) => path === `/examples/${each.id}`);
      document.title = `${scenario ? `${scenario.name} · Examples` : "Examples"} · State machines for Convex`;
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
              {path in pages ? (
                <Reference path={path} />
              ) : isExamples(path) ? (
                <Suspense fallback={<DocsLayout path={path}>{null}</DocsLayout>}>
                  <Examples path={path} />
                </Suspense>
              ) : (
                <Guide path={path} />
              )}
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
    <Intro />
  </StrictMode>,
);
