// Paths, not hashes: the playground's viewer routes by the hash, so the site keeps out of it.
import { useEffect, useState, type AnchorHTMLAttributes } from "react";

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
  else document.getElementById(href.split("#")[1])?.scrollIntoView();
}

/** Preserve the subjects of links into the old seven-step tutorial. */
export function redirectOldTour() {
  const step = location.pathname === "/" && location.hash.match(/^#step-([1-7])$/)?.[1];
  if (!step) return false;
  history.replaceState(null, "", `/example#example-${step}`);
  dispatchEvent(new PopStateEvent("popstate"));
  return true;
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
