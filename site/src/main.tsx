import { WithSettings } from "@viewer/settings";
import { StrictMode, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { Playground } from "./Playground";
import { Reference, pages } from "./Reference";
import { Link, usePath } from "./router";
import { Tour } from "./tour/Tour";
import "./site.css";

function Header({ path }: { path: string }) {
  const here = (href: string) => (path === href ? "here" : undefined);
  return (
    <header className="site-head">
      <Link href="/" className="site-name">
        State machines for Convex
      </Link>
      <nav>
        <Link href="/" className={here("/")}>Tour</Link>
        <Link href="/playground" className={here("/playground")}>Playground</Link>
        <Link href="/api" className={path in pages && path !== "/" ? "here" : undefined}>Reference</Link>
      </nav>
      <span className="site-early">Early preview, not released yet</span>
    </header>
  );
}

function App() {
  const path = usePath();
  useEffect(() => {
    document.title = path === "/" ? "State machines for Convex" : `${pages[path]?.title ?? "Playground"} · State machines for Convex`;
  }, [path]);
  return (
    <WithSettings defaults={{ theme: "system" }}>
      <div className="site">
        <Header path={path} />
        {path === "/playground" ? <Playground /> : path in pages ? <Reference path={path} /> : <Tour />}
      </div>
    </WithSettings>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
