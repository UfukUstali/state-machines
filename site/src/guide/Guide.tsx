// Renders one step-by-step guide page inside the shared traditional docs layout,
// with Previous / Next navigation at the bottom.
import { mdxComponents } from "../Reference";
import { Link } from "../router";
import { DocsLayout } from "./DocsLayout";
import { ChalkNotes } from "./ChalkNotes";
import { Figure } from "./Figure";
import { OrderStory } from "./OrderStory";
import { Video } from "./Video";
import { guideByPath, guidePages } from "./pages";

export function Guide({ path }: { path: string }) {
  const page = guideByPath[path] ?? guidePages[0];
  const prev = guidePages[page.number - 2];
  const next = guidePages[page.number];
  const Page = page.Page;

  const pager = (
    <nav className="page-pager" aria-label="Guide pages">
      {prev ? (
        <Link className="pager-card pager-prev" href={prev.path}>
          <span className="pager-dir">← Previous</span>
          <span className="pager-title">
            {prev.number}. {prev.label}
          </span>
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link className="pager-card pager-next" href={next.path}>
          <span className="pager-dir">Next →</span>
          <span className="pager-title">
            {next.number}. {next.label}
          </span>
        </Link>
      ) : (
        <Link className="pager-card pager-next" href="/playground">
          <span className="pager-dir">Try it live →</span>
          <span className="pager-title">Open the Playground</span>
        </Link>
      )}
    </nav>
  );

  return (
    <DocsLayout path={page.path} pager={pager}>
      <Page components={{ ...mdxComponents, Figure, ChalkNotes, OrderStory, Video }} />
    </DocsLayout>
  );
}
