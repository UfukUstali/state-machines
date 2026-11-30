// The ordered pages of the step-by-step guide.
import type { MDXContent } from "mdx/types";
import Page1 from "./01-overview.mdx";
import Page2 from "./02-states.mdx";
import Page3 from "./03-rules.mdx";
import Page4 from "./04-wiring.mdx";
import Page5 from "./05-calling.mdx";
import Page6 from "./06-diagrams.mdx";
import Page7 from "./07-viewer.mdx";

export type GuidePage = {
  number: number;
  path: string;
  label: string;
  title: string;
  Page: MDXContent;
};

export const guidePages: GuidePage[] = [
  { number: 1, path: "/", label: "Why state machines", title: "Why state machines", Page: Page1 },
  { number: 2, path: "/guide/states", label: "The states", title: "The states, in your schema", Page: Page2 },
  { number: 3, path: "/guide/rules", label: "The rules", title: "The rules, guards and timers", Page: Page3 },
  { number: 4, path: "/guide/wiring", label: "Linked machines", title: "Linked machines and the write guard", Page: Page4 },
  { number: 5, path: "/guide/calling", label: "Calling it", title: "Calling it from mutations and UI", Page: Page5 },
  { number: 6, path: "/guide/diagrams", label: "Diagrams & descriptions", title: "Diagrams and descriptions", Page: Page6 },
  { number: 7, path: "/guide/viewer", label: "The live viewer", title: "The live viewer", Page: Page7 },
];

export const guideByPath: Record<string, GuidePage> = Object.fromEntries(guidePages.map((page) => [page.path, page]));
