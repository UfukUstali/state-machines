import { compile } from "@mdx-js/mdx";
import rehypeShiki from "@shikijs/rehype";
import type { Element, Root } from "hast";
import { describe, expect, it } from "vitest";
import chalk from "../chalk-theme.json";
import { findFileNameComment, rehypeCodeFileName } from "./codeFileName";

/** Every page the site shows that has code blocks: the guide, the Reference and the Examples. */
const pages = import.meta.glob<string>(["./guide/*.mdx", "./reference/*.mdx", "./examples/pages/*.mdx"], { query: "?raw", import: "default", eager: true });

/** Each code block's first line, by page. */
function listFirstLines() {
  return Object.entries(pages).flatMap(([page, source]) => {
    const lines = source.split("\n");
    return lines.flatMap((line, i) => (/^\s*```\w/.test(line) ? [{ page, first: lines[i + 1].trim() }] : []));
  });
}

describe("a code block's file-name comment", () => {
  it("is the name, and a note after a colon or in brackets", () => {
    expect(findFileNameComment("// convex/order.ts")).toEqual({ name: "convex/order.ts" });
    expect(findFileNameComment("// eslint.config.js")).toEqual({ name: "eslint.config.js" });
    expect(findFileNameComment("// convex/functions.ts: import these instead of ./_generated/server")).toEqual({
      name: "convex/functions.ts",
      note: "import these instead of ./_generated/server",
    });
    expect(findFileNameComment("// convex/schema.ts (after a few edits with an agent)")).toEqual({ name: "convex/schema.ts", note: "after a few edits with an agent" });
  });

  it("is never an ordinary comment", () => {
    expect(findFileNameComment("// The admin page. React is a peer dependency, like convex.")).toBeNull();
    expect(findFileNameComment("// rules:      { name, table, field?, description?, history?: false,")).toBeNull();
    expect(findFileNameComment("// ready works the same way: COLLECT, or WENT_COLD after 15 minutes")).toBeNull();
    expect(findFileNameComment("// convex/order.ts and the rest")).toBeNull();
    expect(findFileNameComment("const x = 1; // convex/order.ts")).toBeNull();
  });

  it("is lifted from exactly these blocks on the site's pages", () => {
    const lifted = listFirstLines().flatMap(({ page, first }) => {
      const comment = findFileNameComment(first);
      return comment ? [`${page}: ${comment.name}${comment.note ? ` | ${comment.note}` : ""}`] : [];
    });
    expect(lifted).toMatchInlineSnapshot(`
      [
        "./examples/pages/jobs.mdx: convex/job/job.ts",
        "./examples/pages/lobby.mdx: convex/lobby/match.ts",
        "./examples/pages/lobby.mdx: convex/lobby/player.ts",
        "./examples/pages/order.mdx: convex/order/payment.ts",
        "./examples/pages/order.mdx: convex/order/fulfillment.ts",
        "./examples/pages/subscription.mdx: convex/subscription/subscription.ts",
        "./examples/pages/tea.mdx: convex/order.ts",
        "./guide/01-overview.mdx: convex/schema.ts | after a few edits with an agent",
        "./guide/01-overview.mdx: convex/schema.ts",
        "./guide/01-overview.mdx: convex/order.ts",
        "./guide/01-overview.mdx: convex/convex.config.ts",
        "./guide/02-states.mdx: convex/states.ts",
        "./guide/02-states.mdx: convex/schema.ts",
        "./guide/03-rules.mdx: convex/order.ts",
        "./guide/04-wiring.mdx: convex/machines.ts",
        "./guide/04-wiring.mdx: convex/functions.ts | import these instead of ./_generated/server",
        "./guide/05-calling.mdx: convex/orders.ts",
        "./guide/06-viewer.mdx: convex/viewer.ts",
        "./reference/setup.mdx: convex/states.ts",
        "./reference/setup.mdx: convex/order.ts",
        "./reference/setup.mdx: convex/machines.ts",
        "./reference/setup.mdx: convex/orders.ts",
        "./reference/setup.mdx: convex/viewer.ts",
        "./reference/testing.mdx: eslint.config.js",
      ]
    `);
  });
});

/** A line as Shiki writes it. */
const line = (text: string): Element => ({ type: "element", tagName: "span", properties: { class: "line" }, children: text ? [{ type: "element", tagName: "span", properties: {}, children: [{ type: "text", value: text }] }] : [] });
const block = (...lines: string[]): Root => ({
  type: "root",
  children: [{ type: "element", tagName: "pre", properties: { className: ["shiki"] }, children: [{ type: "element", tagName: "code", properties: {}, children: lines.flatMap((text, i) => (i ? [{ type: "text" as const, value: "\n" }, line(text)] : [line(text)])) }] }],
});
const lift = (tree: Root) => {
  rehypeCodeFileName()(tree);
  const pre = tree.children[0] as Element;
  const code = pre.children[0] as Element;
  const text = code.children.map((node) => (node.type === "text" ? node.value : JSON.stringify((node as Element).children.map((c) => ((c as Element).children[0] as { value: string })?.value)))).join("");
  return { properties: pre.properties, text };
};

describe("lifting it out of a Shiki block", () => {
  it("takes the comment and a blank line after it out of the code, onto the pre", () => {
    const { properties, text } = lift(block("// convex/viewer.ts", "", "export const x = 1;"));
    expect(properties).toMatchObject({ dataFile: "convex/viewer.ts", dataFileLines: 2 });
    expect(properties.dataFileNote).toBeUndefined();
    expect(text).toBe('["export const x = 1;"]');
  });

  it("keeps the code's own lines and its note", () => {
    const { properties, text } = lift(block("// convex/functions.ts: import these", "export const a = 1;", "export const b = 2;"));
    expect(properties).toMatchObject({ dataFile: "convex/functions.ts", dataFileNote: "import these", dataFileLines: 1 });
    expect(text).toBe('["export const a = 1;"]\n["export const b = 2;"]');
  });

  it("leaves a block without one as it was", () => {
    const { properties, text } = lift(block("// The admin page.", "// convex/order.ts"));
    expect(properties.dataFile).toBeUndefined();
    expect(text).toBe('["// The admin page."]\n["// convex/order.ts"]');
  });
});

describe("the site's MDX pipeline", () => {
  it("lifts it after Shiki, inside JSX too, and leaves other blocks alone", async () => {
    const page = "<ChalkNotes>\n\n```ts\n// convex/order.ts\n\nconst x = 1;\n```\n\n</ChalkNotes>\n\n```tsx\n// The admin page.\nconst y = 2;\n```\n";
    // The site's own steps, with only this page's two grammars: loading every one Shiki has takes half a minute on a busy machine.
    const js = String(await compile(page, { rehypePlugins: [[rehypeShiki, { theme: chalk as never, langs: ["ts", "tsx"] }], rehypeCodeFileName] }));
    expect(js).toContain('"data-file": "convex/order.ts"');
    expect(js).toContain('"data-file-lines": "2"');
    expect(js).not.toContain("// convex/order.ts");
    expect(js).toContain("// The admin page.");
  }, 30_000);
});
