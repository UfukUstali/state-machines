// Paths, not hashes: the playground's viewer routes by the hash, so the site keeps out of it.
import { useEffect, useState, type AnchorHTMLAttributes } from "react";
import { legacyRedirect } from "./legacyLinks";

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
