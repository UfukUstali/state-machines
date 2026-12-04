// A code block's first line names the file it shows (`// convex/order.ts`), so the README reads well on GitHub.
// On the site that comment becomes the block's header instead: this rehype step, run after Shiki, takes it out of
// the code and leaves the name and its note on the `pre` (`data-file`, `data-file-note`), where `Pre` draws them.
// `data-file-lines` says how many of the source's lines went, so ChalkNotes still counts lines as written.
import type { Element, ElementContent, Root } from "hast";

export type FileNameComment = { name: string; note?: string };

/**
 * The file a first line of code names: `// path/file.ext`, then nothing, `: a note` or ` (a note)`. Anything else
 * after the name, or no extension on it, is an ordinary comment.
 */
const FILE_NAME_COMMENT = /^\/\/ ((?:[\w.@-]+\/)*[\w@-][\w.@-]*\.[A-Za-z]{1,5})(?::\s+(.+?)|\s+\((.+)\))?\s*$/;

export function findFileNameComment(line: string): FileNameComment | null {
  const found = FILE_NAME_COMMENT.exec(line);
  if (!found) return null;
  const note = found[2] ?? found[3];
  return note ? { name: found[1], note } : { name: found[1] };
}

const textOf = (node: ElementContent): string => (node.type === "text" ? node.value : node.type === "element" ? node.children.map(textOf).join("") : "");
// Shiki writes its classes as a `class` attribute, where hast's own elements have `className`.
const isLine = (node: ElementContent | undefined): node is Element =>
  node?.type === "element" && node.tagName === "span" && String(node.properties.class ?? node.properties.className ?? "").split(/[\s,]+/).includes("line");

/** Takes one line and the newline after it off the front of a Shiki `code`'s children. */
function dropFirstLine(children: ElementContent[]) {
  const end = children.findIndex((node) => node.type === "text" && node.value.includes("\n"));
  children.splice(0, end < 0 ? children.length : end + 1);
}

function liftFileName(pre: Element) {
  const code = pre.children.find((node): node is Element => node.type === "element" && node.tagName === "code");
  const first = code?.children[0];
  if (!code || !isLine(first)) return;
  const comment = findFileNameComment(textOf(first));
  if (!comment) return;
  dropFirstLine(code.children);
  let lines = 1;
  // The blank line that usually follows the comment would leave a gap under the header.
  const next = code.children[0];
  if (isLine(next) && !textOf(next).trim() && code.children.some((node, i) => i > 0 && isLine(node))) {
    dropFirstLine(code.children);
    lines++;
  }
  pre.properties.dataFile = comment.name;
  if (comment.note) pre.properties.dataFileNote = comment.note;
  pre.properties.dataFileLines = lines;
}

type Parent = { children?: unknown[] };

// MDX's JSX elements (page 3's ChalkNotes) hold code blocks too, and aren't hast elements: walk anything with children.
function visitPres(node: Parent) {
  for (const child of node.children ?? []) {
    const each = child as Parent & Partial<Element>;
    if (each.type === "element" && each.tagName === "pre") liftFileName(each as Element);
    else visitPres(each);
  }
}

/** The rehype plugin. */
export const rehypeCodeFileName = () => (tree: Root) => visitPres(tree);
