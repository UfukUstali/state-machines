// The reference pages, outside the tour: each one is a README section (scripts/reference.mjs).
import type { MDXContent } from "mdx/types";
import { useEffect, type ReactNode } from "react";
import Example from "./tour/example.mdx";
import Api from "./reference/api.mdx";
import ExistingApps from "./reference/existing-apps.mdx";
import Faq from "./reference/faq.mdx";
import Patterns from "./reference/patterns.mdx";
import Pieces from "./reference/pieces.mdx";
import Testing from "./reference/testing.mdx";
import { Link } from "./router";

export const pages: Record<string, { title: string; Page: MDXContent }> = {
  "/existing-apps": { title: "Using it in an existing app", Page: ExistingApps },
  "/pieces": { title: "The pieces", Page: Pieces },
  "/api": { title: "API", Page: Api },
  "/patterns": { title: "Patterns", Page: Patterns },
  "/faq": { title: "FAQ", Page: Faq },
  "/testing": { title: "Testing and lint rules", Page: Testing },
  "/example": { title: "Full example: Let's Build It", Page: Example },
};

/** A link in the content: inside the site without a reload, elsewhere in a new tab. */
export const mdxComponents = {
  a: ({ href = "", ...rest }: { href?: string }) => (href.startsWith("/") ? <Link href={href} {...rest} /> : <a href={href} target="_blank" rel="noreferrer" {...rest} />),
  Step: ({ n, title, children }: { n: number; title: string; children: ReactNode }) => <section id={`example-${n}`}><h2>{n}. {title}</h2>{children}</section>,
};

export function ReferenceNav({ path }: { path?: string }) {
  return (
    <nav className="ref-nav">
      <Link href="/" className={path === "/" ? "here" : undefined}>The tour</Link>
      {Object.entries(pages).map(([href, { title }]) => (
        <Link key={href} href={href} className={path === href ? "here" : undefined}>
          {title}
        </Link>
      ))}
    </nav>
  );
}

export function Reference({ path }: { path: string }) {
  const { Page } = pages[path];
  useEffect(() => { if (location.hash.startsWith("#example-")) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, [path]);
  return (
    <div className="ref">
      <aside className="ref-side">
        <ReferenceNav path={path} />
      </aside>
      <article className="prose">
        <Page components={mdxComponents} />
      </article>
    </div>
  );
}
