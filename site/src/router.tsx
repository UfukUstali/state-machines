// Paths, not hashes: the playground's viewer routes by the hash, so the site keeps out of it.
import { useEffect, useState, type AnchorHTMLAttributes } from "react";

const STEP_PATHS: Record<string, string> = {
  "1": "/guide/states",
  "2": "/guide/rules",
  "3": "/guide/wiring",
  "4": "/guide/calling",
  "5": "/guide/viewer",
  "6": "/guide/viewer",
  "7": "/guide/viewer",
};

const CHAPTER_PATHS: Record<string, string> = {
  "1": "/",
  "2": "/guide/rules",
  "3": "/guide/rules",
  "4": "/guide/rules",
  "5": "/guide/calling",
};

/** Map old tour/chapter URLs onto the multi-page guide so existing links keep working. */
export function legacyRedirect(pathname: string, hash: string): string | null {
  // The diagrams page's subject lives on the viewer's page.
  if (pathname === "/guide/diagrams") return "/guide/viewer";
  if (pathname === "/example") {
    const exampleStep = hash.match(/^#example-([1-7])$/)?.[1];
    return exampleStep ? STEP_PATHS[exampleStep] : "/guide/states";
  }
  if (pathname === "/") {
    const step = hash.match(/^#step-([1-7])$/)?.[1];
    if (step) return STEP_PATHS[step];
    const chapter = hash.match(/^#chapter-([1-5])$/)?.[1];
    if (chapter) return CHAPTER_PATHS[chapter];
  }
  return null;
}

export function applyLegacyRedirect(): boolean {
  const target = legacyRedirect(location.pathname, location.hash);
  if (!target || (target === location.pathname && !location.hash)) return false;
  history.replaceState(null, "", target);
  dispatchEvent(new PopStateEvent("popstate"));
  return true;
}

export function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const changed = () => setPath(location.pathname);
    addEventListener("popstate", changed);
    return () => removeEventListener("popstate", changed);
  }, []);
  return path;
}

export function go(href: string) {
  history.pushState(null, "", href);
  dispatchEvent(new PopStateEvent("popstate"));
  if (!href.includes("#")) scrollTo(0, 0);
  else {
    const id = href.split("#")[1];
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }
}

/** A link inside the site: moves without a reload. */
export function Link({ href = "/", onClick, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      href={href}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || !href.startsWith("/")) return;
        event.preventDefault();
        go(href);
      }}
      {...rest}
    />
  );
}
