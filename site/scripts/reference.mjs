// Writes src/reference/*.mdx from the README's reference sections, so the site
// and the README say the same thing. Run after editing the README:
//   node site/scripts/reference.mjs   (from the repo root)
import { readFileSync, writeFileSync } from "node:fs";

const readme = readFileSync(new URL("../../README.md", import.meta.url), "utf8").split("\n");
const section = (heading) => {
  const start = readme.findIndex((line) => line === `## ${heading}`);
  if (start < 0) throw new Error(`No "## ${heading}" in the README`);
  const end = readme.findIndex((line, index) => index > start && line.startsWith("## "));
  return readme.slice(start + 1, end < 0 ? undefined : end).join("\n").trim();
};
const links = (text) =>
  text
    .replaceAll("(#using-it-in-an-existing-app)", "(/existing-apps)")
    .replaceAll("(#lint-rules)", "(/testing#lint-rules)")
    .replace(/\[([^\]]+)\]\(docs\/[^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\(src\/eslint\/README\.md\)/g, "the rules' own README")
    .replace(/\[([^\]]+)\]\(examples\/[^)]+\)/g, "$1");
const pages = {
  setup: { title: "Setting it up, in full", body: [section("How to use it")] },
  "existing-apps": { title: "Using it in an existing app", body: [section("Using it in an existing app")] },
  pieces: { title: "The pieces", body: [section("The pieces")] },
  api: { title: "API", body: [section("API")] },
  patterns: { title: "Patterns", body: [section("Patterns")] },
  faq: { title: "FAQ", body: [section("FAQ")] },
  testing: { title: "Testing", body: [section("Testing"), "## Lint rules", section("Lint rules")] },
};
for (const [slug, { title, body }] of Object.entries(pages)) {
  writeFileSync(new URL(`../src/reference/${slug}.mdx`, import.meta.url), `{/* Written by site/scripts/reference.mjs from the README. Edit the README, then run it. */}\n\n# ${title}\n\n${links(body.join("\n\n"))}\n`);
}
console.log(Object.keys(pages).join(", "));
