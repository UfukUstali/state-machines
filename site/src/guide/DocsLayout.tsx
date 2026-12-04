// Shared traditional two-column docs layout for both the step-by-step guide
// and the reference pages: numbered Guide nav + Reference nav on the left,
// focused prose and inline diagrams on the right.
import { useEffect, useRef, type ReactNode } from "react";
import { referenceNav, pages as referencePages } from "../Reference";
import { Link } from "../router";
import { guideByPath, guidePages } from "./pages";

function SidebarNav({ path, onPick }: { path: string; onPick?: () => void }) {
  return (
    <nav className="docs-nav" aria-label="Documentation">
      <div className="docs-nav-group">
        <div className="docs-nav-heading">
          Guide <span className="side-who">(for humans)</span>
        </div>
        <ol className="docs-steps">
          {guidePages.map((page) => {
            const current = page.path === path;
            const currentGuide = guideByPath[path];
            const done = currentGuide ? page.number < currentGuide.number : false;
            return (
              <li key={page.path} className={current ? "now" : done ? "done" : undefined}>
                <Link href={page.path} aria-current={current ? "page" : undefined} onClick={onPick}>
                  <span className="nav-n">{page.number}</span>
                  <span className="nav-label">{page.label}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
      <div className="docs-nav-group">
        <div className="docs-nav-heading">
          Reference <span className="side-who">(for agents)</span>
        </div>
        <div className="ref-nav">
          {referenceNav.map(({ href, title }) => (
            <Link key={href} href={href} className={path === href || path.startsWith(`${href}/`) ? "here" : undefined} aria-current={path === href ? "page" : undefined} onClick={onPick}>
              {title}
            </Link>
          ))}
        </div>
      </div>
    </nav>
  );
}

/** `label`, for a page outside the guide and the Reference's own: its name on the phone's menu button. */
export function DocsLayout({ path, children, pager, label }: { path: string; children: ReactNode; pager?: ReactNode; label?: string }) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const currentGuide = guideByPath[path];
  const currentRef = referencePages[path];
  const mobileLabel = currentGuide ? `${currentGuide.number}. ${currentGuide.label}` : currentRef ? currentRef.title : (label ?? (path === "/examples" ? "Examples" : "Guide"));

  useEffect(() => {
    if (detailsRef.current) detailsRef.current.open = false;
  }, [path]);

  return (
    <div className="docs-shell">
      <details ref={detailsRef} className="docs-mobile-nav">
        <summary>
          <span className="docs-mobile-current">{mobileLabel}</span>
          <span className="docs-mobile-toggle">All pages</span>
        </summary>
        <div className="docs-mobile-panel">
          <SidebarNav
            path={path}
            onPick={() => {
              if (detailsRef.current) detailsRef.current.open = false;
            }}
          />
        </div>
      </details>
      <aside className="docs-side">
        <SidebarNav path={path} />
      </aside>
      <main className="docs-main">
        <article className="prose">{children}</article>
        {pager}
      </main>
    </div>
  );
}
