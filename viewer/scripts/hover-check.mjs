// Hover check: moves the pointer around the blog fixture the way a person does and fails on jank. Four
// flicker reports in one afternoon (20 Nov) came from a few kinds of thing, each checked here:
// - an element in the drawing swapped or re-inserted on hover (its fade-in restarts, or the pointer's
//   leave/enter fires under a still pointer);
// - a card that blinks off and on, or flashes a neighbour's card, as the pointer crosses a gap;
// - an open state closing under a pointer still on its arrow or pill, or opening and closing over and over
//   while the pointer rests;
// - the drawing moving when only an arrow or pill is hovered.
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

const open = async (hash) => {
  await page.goto(`${base}/#/fixture/postEmail${hash}`);
  await page.waitForTimeout(1500);
  // Per animation frame: which card shows, how many states are open, and where each state box is.
  await page.evaluate(() => {
    window.__frames = [];
    window.__added = [];
    const tick = () => {
      const card = document.querySelector(".mv-card.transition");
      const boxes = [...document.querySelectorAll(".mv-state")].map((el) => {
        const r = el.getBoundingClientRect();
        return `${Math.round(r.x)},${Math.round(r.y)}`;
      });
      window.__frames.push({ at: performance.now(), card: card ? card.innerText.split("\n")[0].slice(0, 24) : "-", open: document.querySelectorAll(".mv-state.open").length, boxes: boxes.join(" ") });
      requestAnimationFrame(tick);
    };
    tick();
    // A re-insert is an element taken out and put back in one update: the same kind of thing, same words. A
    // name newly shown (a faint arrow hovered: its name appears) is an insert, not a re-insert.
    const sign = (node) => `${node.getAttribute("class")}|${node.textContent}`;
    const watched = (node) => node.nodeType === 1 && node.matches?.(".mv-label-lines, .mv-state, .mv-edge");
    new MutationObserver((records) => {
      const removed = new Set(records.flatMap((record) => [...record.removedNodes].filter(watched).map(sign)));
      for (const record of records) for (const node of record.addedNodes) if (watched(node) && removed.has(sign(node))) window.__added.push(sign(node));
    }).observe(document.querySelector(".mv-map"), { subtree: true, childList: true });
  });
};
const reset = () => page.evaluate(() => ((window.__frames = []), (window.__added = [])));
const frames = () => page.evaluate(() => window.__frames);
const added = () => page.evaluate(() => window.__added);
const centres = (selector, pattern) =>
  page.locator(selector).evaluateAll(
    (els, source) =>
      els
        .filter((el) => new RegExp(source).test(el.textContent))
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { text: el.textContent, x: r.x + r.width / 2, y: r.y + r.height / 2 };
        }),
    pattern,
  );
/** Runs of the same value in a list: [[value, frames], ...]. */
const runs = (values) => values.reduce((all, value) => (all.length && all.at(-1)[0] === value ? (all.at(-1)[1]++, all) : [...all, [value, 1]]), []);

// 1. Two states pinned: sweep slowly over every pill by them and back. No card flashes and none blinks out
//    between two, nothing in the drawing is re-inserted, and nothing moves. (Headless, each pointer step takes
//    50-70 ms, so the pointer can rest on a faint arrow long enough to light it and show its name: that's
//    meant, and not counted.)
await open("?s=creatingCampaign,contentSet");
{
  const pills = (await centres(".mv-label-pill", "Failed|Stuck|Cancel|Content set|Sending")).sort((p, q) => p.y - q.y || p.x - q.x);
  await page.mouse.move(pills[0].x, pills[0].y);
  await page.waitForTimeout(400);
  await reset();
  for (const pill of [...pills, ...pills.slice().reverse()]) {
    await page.mouse.move(pill.x, pill.y, { steps: 12 });
    await page.waitForTimeout(120);
  }
  const seen = await frames();
  // How long each card (or no card) showed, in ms. A card for under 80 ms is a flash of something the pointer
  // only passed over; no card for under 80 ms between two is a blink. Hover changes settle for 90 ms, so
  // either means a target was set without settling.
  const spells = [];
  for (const frame of seen) {
    if (spells.length && spells.at(-1).card === frame.card) spells.at(-1).end = frame.at;
    else spells.push({ card: frame.card, start: frame.at, end: frame.at });
  }
  const short = spells.filter((spell, i) => i > 0 && i < spells.length - 1 && spells[i + 1].start - spell.start < 80);
  if (short.length)
    problems.push(`sweeping pills, ${short.length} flash or blink: ${spells.map((spell, i) => `${spell.card} ${Math.round((spells[i + 1]?.start ?? spell.end) - spell.start)}ms`).join(" > ")}`);
  if (new Set(seen.map((frame) => frame.boxes)).size > 1) problems.push("sweeping pills moved the drawing");
  const re = await added();
  if (re.length) problems.push(`sweeping pills re-inserted ${re.length} drawing elements: ${[...new Set(re)].join(", ")}`);
}

// 2. Resting on a pill: one card the whole time.
{
  const [stuck] = await centres(".mv-label-pill", "^Stuck$");
  await page.mouse.move(stuck.x, stuck.y, { steps: 3 });
  await page.waitForTimeout(300);
  await reset();
  await page.waitForTimeout(1500);
  const shown = [...new Set((await frames()).map((frame) => frame.card))];
  if (shown.length !== 1 || shown[0] !== "STUCK") problems.push(`resting on the Stuck pill, the card went: ${shown.join(" > ")}`);
}

// 3. Nothing pinned: a state opened by hover stays open while the pointer is on its pill.
await open("");
{
  const [state] = await centres(".mv-state", "^Checking live");
  await page.mouse.move(state.x, state.y, { steps: 4 });
  // Its pills are where they'll stay once it's open and done gliding: measured mid-glide, the pointer aimed at
  // where a pill was and landed on the board.
  await page.waitForFunction(() => document.querySelector(".mv-state.open") && !document.querySelector(".mv-map.gliding"));
  await page.waitForTimeout(300);
  const [stuck] = await centres(".mv-label-pill", "^Stuck$");
  await page.mouse.move(stuck.x, stuck.y, { steps: 8 });
  await reset();
  await page.waitForTimeout(1200);
  if ((await frames()).some((frame) => frame.open === 0)) problems.push("Checking live closed while the pointer rested on its Stuck pill");
}

// 4. Nothing pinned: go down the column of states, resting on each. While rested on, it stays open: nothing
//    opens and closes over and over.
await open("");
{
  const names = (await centres(".mv-state", ".")).sort((p, q) => p.y - q.y).map((state) => state.text.trim().slice(0, 8));
  for (const name of names) {
    const [now] = await centres(".mv-state", `^${name}`);
    if (!now) continue;
    await page.mouse.move(now.x, now.y - 4, { steps: 6 });
    await page.waitForTimeout(250);
    await reset();
    await page.waitForTimeout(700);
    const opens = runs((await frames()).map((frame) => frame.open));
    if (opens.length > 1) problems.push(`resting on ${name}, open states went ${opens.map(([n, f]) => `${n}x${f}`).join(" > ")}`);
  }
}

// 5. Two states pinned: hovering a third opens it without the pinned ones' words blanking and wiping back in.
await open("?s=creatingCampaign,contentSet");
{
  await page.evaluate(() => {
    window.__clips = [];
    const tick = () => {
      for (const body of document.querySelectorAll(".mv-state.picked .mv-state-body")) window.__clips.push(getComputedStyle(body).clipPath);
      requestAnimationFrame(tick);
    };
    tick();
  });
  const [queued] = await centres(".mv-state", "^Queued");
  await page.mouse.move(queued.x, queued.y, { steps: 5 });
  await page.waitForTimeout(700);
  const clipped = (await page.evaluate(() => window.__clips)).filter((clip) => clip !== "none" && !/^inset\(0(px)?( 0(px)?)*\)$/.test(clip));
  if (clipped.length) problems.push(`opening Queued beside two pinned states, the pinned ones' words were clipped in ${clipped.length} frames (${clipped[0]})`);
}

// 6. Clicking a pill while states are pinned keeps them pinned.
{
  const [pill] = await centres(".mv-label-pill", "^Sending$");
  await page.mouse.click(pill.x, pill.y);
  await page.waitForTimeout(400);
  if (!page.url().includes("creatingCampaign") || !page.url().includes("contentSet")) problems.push(`clicking the Sending pill unpinned states (url ${page.url()})`);
}

// 7. Dragging the board from its background moves the drawing, and the dots with it. Passing over states on
//    the way opens none, and letting go keeps the pinned states pinned.
await open("?s=contentSet");
{
  await page.mouse.move(150, 700);
  await page.mouse.down();
  const [queued] = await centres(".mv-state", "^Queued");
  await page.mouse.move(queued.x, queued.y + 300, { steps: 20 });
  await page.waitForTimeout(500);
  const during = await page.evaluate(() => document.querySelectorAll(".mv-state.open").length);
  await page.mouse.up();
  await page.waitForTimeout(300);
  const after = await page.evaluate(() => ({ moved: document.querySelector(".mv-drawing").style.translate, dots: getComputedStyle(document.querySelector(".mv-diagram"), "::before").backgroundPosition }));
  if (during !== 1) problems.push(`dragging the board over states opened them (${during} open)`);
  if (!after.moved || after.moved === "0px") problems.push("dragging the board didn't move the drawing");
  if (after.dots.startsWith("12px 12px")) problems.push("dragging the board left its dots behind");
  if (!page.url().includes("contentSet")) problems.push("letting go of a drag unpinned states");
}

await browser.close();
if (problems.length) {
  console.error(`Hover check failed:\n- ${problems.join("\n- ")}`);
  process.exit(1);
}
console.log("Hover check passed.");
