// Hover check: moves the pointer around the blog fixture the way a person does and fails if anything in the
// drawing flickers. Three flickers in one afternoon (20 Nov) all came from the same kind of thing: an element
// in the drawing being swapped or re-inserted on hover (its fade-in restarts, or the pointer's leave/enter
// fires), or an open state closing under a pointer that's still on its arrow.
//
// Needs the dev server (`npm run dev`) and Playwright, which isn't a dependency here: point PLAYWRIGHT_FROM at
// any folder whose node_modules has it.
//   PLAYWRIGHT_FROM=/tmp taskpolicy -c utility node scripts/hover-check.mjs
import { createRequire } from "node:module";

const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ? `${process.env.PLAYWRIGHT_FROM}/` : import.meta.url)("playwright");

const base = process.env.VIEWER_URL ?? "http://localhost:5191";
const problems = [];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1500 }, colorScheme: "dark" });

const watch = () =>
  page.evaluate(() => {
    window.__cards = [];
    window.__added = [];
    const tick = () => {
      const card = document.querySelector(".mv-card.transition");
      window.__cards.push(card ? card.innerText.split("\n")[0] : "-");
      requestAnimationFrame(tick);
    };
    tick();
    new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.addedNodes)
          if (node.nodeType === 1 && node.matches?.(".mv-label-lines, .mv-state, .mv-edge")) window.__added.push(node.getAttribute("class"));
    }).observe(document.querySelector(".mv-map"), { subtree: true, childList: true });
  });
const centre = async (selector, text) => {
  const box = await page.locator(selector, { hasText: text }).first().boundingBox();
  if (!box) throw new Error(`No ${selector} with "${text}"`);
  return [box.x + box.width / 2, box.y + box.height / 2];
};

// 1. A pinned state: crossing its arrows' pills re-inserts nothing, and resting on a pill keeps one card.
await page.goto(`${base}/#/fixture/postEmail?s=creatingCampaign`);
await page.waitForTimeout(1500);
await watch();
for (let round = 0; round < 3; round++)
  for (const name of ["Failed", "Stuck", "Cancel", "Content set"]) {
    const [x, y] = await centre(".mv-label-pill", name);
    await page.mouse.move(x, y, { steps: 5 });
    await page.waitForTimeout(150);
  }
const [sx, sy] = await centre(".mv-label-pill", "Stuck");
await page.mouse.move(sx, sy, { steps: 3 });
await page.evaluate(() => (window.__cards = []));
await page.waitForTimeout(1500);
const resting = [...new Set(await page.evaluate(() => window.__cards))];
if (resting.length !== 1 || resting[0] !== "STUCK") problems.push(`resting on the Stuck pill, the card went: ${resting.join(" > ")}`);
const added = await page.evaluate(() => window.__added);
if (added.length) problems.push(`hovering pills re-inserted ${added.length} drawing elements: ${[...new Set(added)].join(", ")}`);

// 2. A state opened by hover stays open while the pointer is on one of its pills.
await page.goto(`${base}/#/fixture/postEmail`);
await page.waitForTimeout(1500);
const [cx, cy] = await centre(".mv-state", "Checking live");
await page.mouse.move(cx, cy, { steps: 4 });
await page.waitForTimeout(500);
const [px, py] = await centre(".mv-label-pill", "Stuck");
await page.mouse.move(px, py, { steps: 8 });
const open = [];
for (let i = 0; i < 30; i++) {
  open.push(await page.evaluate(() => document.querySelectorAll(".mv-state.open").length));
  await page.waitForTimeout(40);
}
if (open.some((n) => n === 0)) problems.push("Checking live closed while the pointer rested on its Stuck pill");

await browser.close();
if (problems.length) {
  console.error(`Hover check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("Hover check passed.");
