// The Examples pages, under the Reference: the gallery at /examples, and a page per example at /examples/<id>,
// written by scripts/examples.ts from the example's README and its machines' files.
import type { MDXContent } from "mdx/types";
import { DocsLayout } from "../guide/DocsLayout";
import { mdxComponents } from "../Reference";
import { Link } from "../router";
import { Gallery } from "./Gallery";
import { Machines } from "./Machines";
import { scenarios } from "./scenarios";

const written = import.meta.glob<MDXContent>("./pages/*.mdx", { eager: true, import: "default" });
const pageOf = (id: string) => written[`./pages/${id}.mdx`];

export default function Examples({ path }: { path: string }) {
  const scenario = scenarios.find((each) => path === `/examples/${each.id}`);
  const Page = scenario && pageOf(scenario.id);
  if (!scenario || !Page) return <Gallery />;
  return (
    <DocsLayout path={path} label={scenario.name}>
      <nav className="example-crumb" aria-label="Breadcrumb">
        <Link href="/examples">Examples</Link> / <span aria-current="page">{scenario.name}</span>
      </nav>
      <div className="example-page">
        <Page components={{ ...mdxComponents, Machines }} />
      </div>
    </DocsLayout>
  );
}
