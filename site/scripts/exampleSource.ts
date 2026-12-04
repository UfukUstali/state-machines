// Reads one shown example out of the repo and writes its page, for scripts/examples.ts and its test: its words
// from the example app's README, and each machine's rules from its file, with the TypeScript parser, so they are
// the code as it is.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import ts from "typescript";
import { folderOf, githubFile, githubFolder, type Scenario } from "../src/examples/scenarios";

const repo = new URL("../../", import.meta.url);
export const inRepo = (path: string) => existsSync(new URL(path, repo));
const read = (path: string) => readFileSync(new URL(path, repo), "utf8");

/** A file the page lists: its paths in the repo, and the README's line for it, as markdown with the paths linked to GitHub. */
export type Listed = { paths: string[]; line: string };
export type Rules = { machine: string; file: string; code: string };
export type Source = {
  readme: string;
  description: string[];
  shows: string[];
  notes: string[];
  files: Listed[];
  rules: Rules[];
};

/** Paragraphs and lists, split on blank lines. */
const blocks = (lines: string[]) =>
  lines
    .join("\n")
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
const bullets = (block: string) => block.split(/\n(?=- )/).map((item) => item.replace(/^- /, "").replace(/\s*\n\s*/g, " "));

/** A README's lines from a heading to the next one at its level. */
function under(lines: string[], heading: (line: string) => boolean, file: string) {
  const start = lines.findIndex(heading);
  if (start < 0) throw new Error(`${file} has no such heading`);
  const end = lines.findIndex((line, index) => index > start && /^##? /.test(line));
  return lines.slice(start + 1, end < 0 ? undefined : end);
}

export function readSource(scenario: Scenario): Source {
  const app = `examples/${scenario.app}`;
  const readme = `${app}/README.md`;
  const lines = read(readme).split("\n");
  const body = scenario.section
    ? under(lines, (line) => new RegExp(`^## \\d+\\. ${scenario.section}$`).test(line), readme)
    : under(lines, (line) => line.startsWith("# "), readme);
  const parts = blocks(body);
  const showsAt = parts.indexOf("It shows:");
  if (showsAt < 0 || !parts[showsAt + 1]?.startsWith("- ")) throw new Error(`${readme}: ${scenario.name} has no "It shows:" list`);
  const filesAt = parts.findIndex((part) => part.startsWith("Files, in "));

  // The files: a section's own list, or, where the README is the one example, its `## Files`.
  const fileParts = scenario.section ? parts.slice(filesAt) : blocks(under(lines, (line) => line === "## Files", readme));
  if (scenario.section && filesAt < 0) throw new Error(`${readme}: ${scenario.name} has no "Files, in" list`);
  const base = scenario.section ? `${app}/${fileParts[0].match(/^Files, in `([^`]+)`:/)![1].replace(/\/$/, "")}` : app;
  const files = bullets(fileParts[scenario.section ? 1 : 0]).map((item) => {
    const [lead, ...rest] = item.split(": ");
    const paths = [...lead.matchAll(/`([^`]+)`/g)].map((match) => `${base}/${match[1]}`);
    const line = `${lead.replace(/`([^`]+)`/g, (_, name: string) => `[\`${name}\`](${githubFile(`${base}/${name}`)})`)}: ${rest.join(": ")}`;
    return { paths, line };
  });

  return {
    readme,
    description: parts.slice(0, showsAt),
    shows: bullets(parts[showsAt + 1]),
    notes: parts.slice(showsAt + 2, scenario.section ? filesAt : undefined),
    files,
    rules: scenario.machines.map((machine) => rulesOf(scenario, machine)),
  };
}

/** The rules a machine runs: the object `defineMachine` takes second, as written in its file. */
function rulesOf(scenario: Scenario, machine: string): Rules {
  // A whole app's machines are in its convex/ folder.
  const folder = scenario.folder ? folderOf(scenario) : `${folderOf(scenario)}/convex`;
  const files = readdirSync(new URL(`${folder}/`, repo)).filter((name) => name.endsWith(".ts") && !/\.(test|check|fixture)\.ts$/.test(name));
  for (const name of files) {
    const path = `${folder}/${name}`;
    const text = read(path);
    const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true);
    let found: Rules | undefined;
    const visit = (node: ts.Node) => {
      if (found) return;
      if (ts.isCallExpression(node) && node.expression.getText(source) === "defineMachine") {
        const [, rules, code] = node.arguments;
        if (rules && ts.isObjectLiteralExpression(rules) && nameOf(rules) === machine) {
          const declared = ts.isVariableDeclaration(node.parent) ? node.parent.name.getText(source) : machine;
          found = { machine, file: path, code: render(declared, rules, code, source) };
          return;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (found) return found;
  }
  throw new Error(`No defineMachine for "${machine}" in ${folder}`);
}

const nameOf = (rules: ts.ObjectLiteralExpression) => {
  const name = rules.properties.find((item) => ts.isPropertyAssignment(item) && item.name.getText() === "name");
  return name && ts.isPropertyAssignment(name) && ts.isStringLiteral(name.initializer) ? name.initializer.text : undefined;
};

/** `export const x = defineMachine(schema, { rules }, ...)`, dedented, with the code behind the rules named in a comment. */
function render(declared: string, rules: ts.ObjectLiteralExpression, code: ts.Expression | undefined, source: ts.SourceFile) {
  const { character } = source.getLineAndCharacterOfPosition(rules.getStart(source));
  const indent = new RegExp(`^ {0,${character}}`);
  const [first, ...rest] = rules.getText(source).split("\n");
  const body = [first, ...rest.map((line) => line.replace(indent, ""))].join("\n");
  const keys = code && ts.isObjectLiteralExpression(code) ? code.properties.map((item) => item.name?.getText(source)).filter(Boolean) : [];
  const named = keys.length > 1 ? `${keys.slice(0, -1).join(", ")} and ${keys[keys.length - 1]}` : keys[0];
  const tail = named ? `, {\n  // The code behind the rules: ${named}.\n}` : "";
  return `export const ${declared} = defineMachine(schema, ${body}${tail});`;
}

/** README markdown as MDX: braces and tags outside code are text, and links inside the example go to GitHub. */
const mdx = (text: string, scenario: Scenario) =>
  text
    .split(/(`[^`]*`)/)
    .map((part) => (part.startsWith("`") ? part : part.replace(/[{}]/g, "\\$&").replace(/</g, "&lt;")))
    .join("")
    .replace(/\]\((?!https?:|\/|#)([^)]+)\)/g, (_, path: string) => `](${githubFile(`examples/${scenario.app}/${path}`)})`);

/** An example's page, as scripts/examples.ts writes it to src/examples/pages/<id>.mdx. */
export function pageOf(scenario: Scenario) {
  const source = readSource(scenario);
  return [
    `{/* Written by site/scripts/examples.ts from ${source.readme} and the machines' files. Edit those, then run it. */}`,
    `# ${scenario.name}`,
    ...source.description.map((part) => mdx(part, scenario)),
    `<Machines app="${scenario.app}" names={${JSON.stringify(scenario.machines)}} />`,
    "## What it shows",
    source.shows.map((item) => `- ${mdx(item, scenario)}`).join("\n"),
    ...source.notes.map((part) => mdx(part, scenario)),
    "## The rules",
    ...source.rules.map((rules) => ["```ts", `// ${rules.file.slice(`examples/${scenario.app}/`.length)}`, rules.code, "```"].join("\n")),
    "## Files",
    source.files.map((file) => `- ${mdx(file.line, scenario)}`).join("\n"),
    `[See the code on GitHub](${githubFolder(folderOf(scenario))})`,
  ].join("\n\n") + "\n";
}
