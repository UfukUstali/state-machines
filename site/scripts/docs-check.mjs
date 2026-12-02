// Browser check for the traditional multi-page docs site. Run with utility QoS:
// PLAYWRIGHT_FROM=/path/with/playwright taskpolicy -c utility node site/scripts/docs-check.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(path.join(process.env.PLAYWRIGHT_FROM ?? process.cwd(), "package.json"));
const { chromium } = require("playwright");

function findCachedChrome() {
  if (process.env.PLAYWRIGHT_CHROME) return process.env.PLAYWRIGHT_CHROME;
  const cacheDir = path.join(os.homedir(), "Library/Caches/ms-playwright");
  if (!existsSync(cacheDir)) return undefined;
  const dirs = readdirSync(cacheDir).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse();
  for (const dir of dirs) {
    const candidate = path.join(cacheDir, dir, "chrome-headless-shell-mac-arm64/chrome-headless-shell");
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

const base = process.env.DOCS_URL ?? "http://localhost:5193";
const output = process.env.DOCS_SHOTS ?? "/private/var/folders/rh/6mwtgc150llc9g21bybfslpm0000gn/T/opencode/state-machines-docs-check";
await mkdir(output, { recursive: true });

const GUIDE_PAGES = [
  { n: 1, path: "/", heading: "Why state machines" },
  { n: 2, path: "/guide/states", heading: "The states, in your schema" },
  { n: 3, path: "/guide/rules", heading: "The rules, guards and timers" },
  { n: 4, path: "/guide/wiring", heading: "Putting it together" },
  { n: 5, path: "/guide/calling", heading: "Calling it from mutations and UI" },
  { n: 6, path: "/guide/diagrams", heading: "Diagrams and descriptions" },
  { n: 7, path: "/guide/viewer", heading: "The live viewer" },
];

const executablePath = existsSync(chromium.executablePath()) ? undefined : findCachedChrome();
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const errors = [];

try {
  // Use light OS preference + light saved viewer settings to prove the chalkboard theme stays locked.
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: "light", reducedMotion: "reduce" });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem("machines-viewer:settings:v1", JSON.stringify({ theme: "light", direction: "vertical", detail: "quiet" }));
  });

  const shot = (name) => page.screenshot({ path: `${output}/${name}.png`, fullPage: true });

  await page.goto(base);
  await page.getByRole("heading", { level: 1 }).waitFor();

  // Classic classroom green chalkboard stays locked even under light OS + light localStorage.
  const boardBg = await page.locator(".board-surface").evaluate((el) => getComputedStyle(el).backgroundColor);
  assert.equal(boardBg, "rgb(31, 68, 52)", `expected classroom green board background, got ${boardBg}`);
  const rootTheme = await page.locator(".mv").first().getAttribute("data-theme");
  assert.equal(rootTheme, "dark");

  // Clutter items Mike removed stay gone, checked by visible content/DOM rather than deleted class names.
  const headerText = await page.locator(".site-head").innerText();
  assert.doesNotMatch(headerText, /early preview|not released/i, `unexpected header badge: ${headerText}`);
  const headerLinks = await page.locator(".site-head a").allInnerTexts();
  assert.deepEqual(headerLinks.map((t) => t.replace(/\s+/g, " ").trim()), [
    "State Machines",
    "Guide",
    "Playground",
    "Reference",
  ]);
  assert.equal(await page.locator(".site-head .brand-convex").count(), 1, "expected Convex logo mark in header");
  const sideText = await page.locator(".docs-side").innerText();
  assert.doesNotMatch(sideText, /you['’]re here/i, `unexpected sidebar pointer: ${sideText}`);
  assert.match(sideText, /Guide \(for humans\)/, "expected Guide (for humans) sidebar heading");
  assert.match(sideText, /Reference \(for agents\)/, "expected Reference (for agents) sidebar heading");
  const strayBoardSvgs = await page.evaluate(() =>
    [...document.querySelectorAll(".site svg")].filter(
      (el) => !el.closest(".chalk-defs, .docs-nav, .prose, .doc-figure, .code-block, .site-head, .chalk-tray"),
    ).length,
  );
  assert.equal(strayBoardSvgs, 0, "unexpected decorative background SVG on the board");

  // Step through all 7 guide pages via the Next pager button.
  for (let i = 0; i < GUIDE_PAGES.length; i++) {
    const expected = GUIDE_PAGES[i];
    await page.getByRole("heading", { level: 1, name: new RegExp(expected.heading) }).waitFor();
    assert.equal(new URL(page.url()).pathname, expected.path);

    // Every numbered sidebar item 1..7 must be visible on desktop.
    const visibleNumbers = await page.locator(".docs-side .docs-steps .nav-n").evaluateAll((els) =>
      els.filter((el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0).map((el) => el.textContent?.trim()),
    );
    assert.deepEqual(visibleNumbers, ["1", "2", "3", "4", "5", "6", "7"]);

    // Every page has a chalk-framed figure or code block (page 4 is all code), and every chalk frame must settle onto its container's real pixel edges.
    const framed = await page.locator(".chalk-boxed").count();
    assert.ok(framed >= 1, `expected a framed figure or code block on page ${expected.n}`);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".chalk-boxed")].every((box) => {
          const path = box.querySelector(".chalk-frame path");
          if (!path) return false;
          const b = box.getBoundingClientRect();
          const p = path.getBoundingClientRect();
          return (
            Math.abs(p.top - b.top) <= 4 &&
            Math.abs(p.bottom - b.bottom) <= 4 &&
            Math.abs(p.left - b.left) <= 4 &&
            Math.abs(p.right - b.right) <= 4
          );
        }),
      undefined,
      { timeout: 2_000 },
    );

    if (expected.n !== 5) {
      await page.waitForTimeout(200);
      await shot(`page-${expected.n}-desktop`);
    }

    if (expected.n === 5) {
      // The playable board follows the real order rules: the coffee example's manifest and shot limit.
      const readout = page.locator(".board-readout code");
      const label = (event) => page.locator(`.board-label[aria-label="Send ${event}"]`);
      const said = (text) => page.waitForFunction((t) => document.querySelector(".board-readout code")?.textContent?.includes(t), text);
      await page.waitForTimeout(200);
      await shot("page-5-desktop");
      await page.locator(".board").scrollIntoViewIfNeeded();
      assert.match(await readout.textContent(), /NOBODY_STARTED due in 2:00/);
      await label("PLACE").click();
      await said("NOT_ACCEPTED");
      assert.match(await readout.textContent(), /PLACE isn't possible in order/);
      for (const shots of [2, 3, 4]) {
        await label("ADD_SHOT").click();
        await page.waitForFunction((n) => document.querySelector(".board-sub")?.textContent === `shots: ${n}`, shots);
      }
      await label("ADD_SHOT").click();
      await said("GUARD_BLOCKED");
      assert.match(await readout.textContent(), /That's already four shots\./);
      await page.locator(".doc-figure:has(.board)").screenshot({ path: `${output}/board-refused-fifth-shot.png` });
      await label("START").click();
      await said('to: "brewing"');
      assert.match(await readout.textContent(), /barista: "Sam"/);
      await label("CANCEL").click();
      await said("CANCEL isn't possible while brewing. It's possible from waiting.");
      await page.locator(".board-label[aria-label^='Skip ahead']").click();
      await said("no NOBODY_STARTED pending");
      await page.locator(".board-rub:not(.board-skip)").click();
      await said("due in 2:00");
      // Skip ahead: the timer fires as it would at its deadline, and the order is refunded.
      await page.locator(".board-skip").click();
      await said('to: "refunded"');
      assert.match(await readout.textContent(), /the timer sent NOBODY_STARTED at its deadline/);
      await page.waitForTimeout(200);
      await page.locator(".doc-figure:has(.board)").screenshot({ path: `${output}/board-timer-fired.png` });
      await label("ADD_SHOT").click();
      await said("refunded is final. Nothing more can happen.");
      await page.locator(".board-rub:not(.board-skip)").click();
      await said("due in 2:00");
    }

    if (i < GUIDE_PAGES.length - 1) {
      await page.locator(".page-pager .pager-next").click();
    }
  }

  // Previous link and browser Back work.
  await page.locator(".page-pager .pager-prev").click();
  assert.equal(new URL(page.url()).pathname, "/guide/diagrams");
  await page.goBack();
  assert.equal(new URL(page.url()).pathname, "/guide/viewer");

  // Legacy links redirect cleanly.
  for (const [from, to] of [
    ["/#step-1", "/guide/states"],
    ["/#step-4", "/guide/calling"],
    ["/#step-7", "/guide/viewer"],
    ["/#chapter-1", "/"],
    ["/#chapter-3", "/guide/rules"],
    ["/example", "/guide/states"],
  ]) {
    await page.goto(`${base}${from}`);
    await page.waitForURL((url) => url.pathname === to, { timeout: 5_000 });
  }

  // Reference page uses the same unified docs layout.
  await page.goto(`${base}/api`);
  await page.getByRole("heading", { level: 1, name: "API" }).waitFor();
  assert.equal(await page.locator(".docs-side .docs-steps li").count(), 7);
  await shot("reference-api-desktop");

  // Check responsive widths (no horizontal overflow, visible numbers).
  for (const width of [320, 390, 1280, 1440, 2400]) {
    await page.setViewportSize({ width, height: 900 });
    for (const target of ["/", "/guide/rules", "/guide/viewer"]) {
      await page.goto(`${base}${target}`);
      await page.getByRole("heading", { level: 1 }).waitFor();
      await page.waitForTimeout(180);
      const dims = await page.evaluate(() => ({ width: innerWidth, page: document.documentElement.scrollWidth }));
      assert.ok(dims.page <= dims.width, `${target} overflow at ${width}: ${JSON.stringify(dims)}`);
      // Overflow clipping hides a too-wide header from scrollWidth, so check each link fits.
      await page.evaluate(() => document.fonts.ready);
      const cut = await page.locator(".site-head a").evaluateAll((els) => els.map((el) => [el.textContent, el.getBoundingClientRect().right]).filter(([, right]) => right > innerWidth));
      assert.deepEqual(cut, [], `header links cut off at ${width}px on ${target}`);
      if (width >= 1280) {
        const count = await page.locator(".docs-side .docs-steps .nav-n").evaluateAll((els) =>
          els.filter((el) => el.getBoundingClientRect().width > 0).length,
        );
        assert.equal(count, 7, `step numbers missing at ${width}px on ${target}`);
      } else {
        assert.equal(await page.locator(".docs-mobile-nav").isVisible(), true);
        if (width === 390 && target === "/") {
          await shot("page-1-phone");
          await page.locator(".docs-mobile-nav summary").click();
          await shot("page-1-phone-nav");
        }
        if (width === 390 && target === "/guide/rules") {
          await shot("page-3-phone");
          await page.goto(`${base}/guide/calling`);
          await page.getByRole("heading", { level: 1 }).waitFor();
          await page.waitForTimeout(180);
          const calling = await page.evaluate(() => ({ width: innerWidth, page: document.documentElement.scrollWidth }));
          assert.ok(calling.page <= calling.width, `/guide/calling overflow at ${width}: ${JSON.stringify(calling)}`);
          await shot("page-5-phone");
        }
      }
    }
  }

  // The board's timer keeps a real deadline through a sleeping tab, the board keeps its
  // state across the phone breakpoint, and copy only claims success when it worked.
  {
    const board = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    board.on("pageerror", (error) => errors.push(error.message));
    await board.clock.install();
    await board.goto(`${base}/guide/calling`);
    await board.locator(".board").scrollIntoViewIfNeeded();
    await board.clock.runFor(1500);
    await board.locator('.board-label[aria-label="Send ADD_SHOT"]').click();
    await board.clock.runFor(500);
    await board.waitForFunction(() => document.querySelector(".board-sub")?.textContent === "shots: 2");
    // The real two minutes, as m:ss, counting down.
    await board.clock.runFor(2000);
    assert.match(await board.locator(".board-clock").textContent(), /^1:5\d$/);
    await board.setViewportSize({ width: 844, height: 390 });
    await board.clock.runFor(500);
    assert.equal(await board.locator(".board-sub").textContent(), "shots: 2", "rotating the phone reset the board");
    await board.clock.fastForward(121000);
    await board.clock.runFor(1000);
    await board.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes('to: "refunded"'));
    // The keyboard sends too: Enter on a focused label, after the row has moved on.
    await board.locator('.board-label[aria-label="Send START"]').focus();
    await board.keyboard.press("Enter");
    await board.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes("refunded is final"));
    await board.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) } });
      document.execCommand = () => false;
    });
    await board.locator(".code-copy").first().click();
    await board.locator(".code-copy.failed").first().waitFor();
    assert.equal(await board.locator(".code-copy").first().textContent(), "couldn't copy");
    await board.close();
  }

  // Hovering a state on Page 1 expands the figure horizontally into the open right chalkboard margin,
  // fades out the margin note, keeps Abandoned unclipped (even after panning right), and collapses back at rest.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base);
  await page.locator(".doc-figure").scrollIntoViewIfNeeded();
  await page.waitForTimeout(200);
  const restW = Math.round((await page.locator(".doc-figure").boundingBox()).width);
  const tBox = await page.locator(".doc-figure .mv-state[data-kind='abandoned']").boundingBox();
  await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 4 });
  await page.waitForFunction(() => document.querySelector(".doc-figure.expanded-x") && document.querySelector(".doc-figure .mv-state.open"));
  await page.waitForTimeout(300);
  const openMeasure = await page.evaluate(() => {
    const fig = document.querySelector(".doc-figure").getBoundingClientRect();
    const board = document.querySelector(".board-surface").getBoundingClientRect();
    const open = document.querySelector(".doc-figure .mv-state.open").getBoundingClientRect();
    const pointer = document.querySelector(".doc-figure .chalk-pointer");
    return {
      figW: Math.round(fig.width),
      figRight: Math.round(fig.right),
      boardRight: Math.round(board.right),
      openRight: Math.round(open.right),
      pointerOpacity: pointer ? getComputedStyle(pointer).opacity : null,
    };
  });
  assert.ok(openMeasure.figW > restW + 80, `expected figure to widen on hover (rest ${restW}, open ${openMeasure.figW})`);
  assert.ok(openMeasure.figRight <= openMeasure.boardRight - 10, `expanded figure overflowed board (${openMeasure.figRight} > ${openMeasure.boardRight})`);
  assert.ok(openMeasure.openRight <= openMeasure.figRight - 4, `opened Abandoned clipped on right (${openMeasure.openRight} > ${openMeasure.figRight})`);
  assert.equal(openMeasure.pointerOpacity, "0", "margin note should fade out while figure expands right");
  await shot("page-1-expanded-x-desktop");
  // Moving away collapses the figure back to prose width cleanly.
  await page.mouse.move(20, 20, { steps: 4 });
  await page.waitForFunction(() => !document.querySelector(".doc-figure.expanded-x"));
  await page.waitForTimeout(300);
  const backW = Math.round((await page.locator(".doc-figure").boundingBox()).width);
  assert.equal(backW, restW, `expected figure to return to ${restW}px, got ${backW}px`);

  // Saved localStorage preference was never clobbered by docs pages.
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("machines-viewer:settings:v1")).theme), "light");

  // Playground loads cleanly in the chalk theme.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/playground`);
  await page.locator(".playground-note").waitFor();
  assert.match(await page.locator(".playground-note").first().textContent(), /coffee shop/);
  await page.waitForTimeout(1500);
  await shot("playground-desktop");

  assert.deepEqual(errors, []);
  // Figures carry no caption strip and never show scroll bars of their own (the diagram fits its width).
for (const path of ["/", "/guide/states", "/guide/rules"]) {
  await page.goto(`${base}${path}`);
  await page.waitForSelector(".doc-figure-body");
  assert.equal(await page.locator(".doc-figure figcaption").count(), 0, `figure caption came back on ${path}`);
  const scrolls = await page.evaluate(() => [...document.querySelectorAll(".doc-figure-body")].map((el) => getComputedStyle(el).overflow).filter((o) => /auto|scroll/.test(o)));
  assert.deepEqual(scrolls, [], `a figure on ${path} can show scroll bars`);
}

// Page 3's chalk notes, with motion on: scrolled through, every note lights its lines and draws in,
// and no note sits off screen (the board clips overflow, so scrollWidth wouldn't show it).
for (const width of [390, 1440]) {
  const moving = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "no-preference" });
  const pageErrors = [];
  moving.on("pageerror", (error) => pageErrors.push(error.message));
  // A note pointing past the end of the code is skipped with a warning: that's a failure here.
  moving.on("console", (msg) => msg.text().startsWith("ChalkNotes:") && pageErrors.push(msg.text()));
  await moving.goto(`${base}/guide/rules`);
  await moving.locator(".chalk-brace").first().waitFor();
  for (let y = 0; y < 3000; y += 250) {
    await moving.evaluate((y) => scrollTo(0, y), y);
    await moving.waitForTimeout(60);
  }
  await moving.waitForTimeout(500);
  const notes = await moving.evaluate(() => ({
    key: document.querySelectorAll(".chalk-notes-key li").length,
    braces: document.querySelectorAll(".chalk-brace").length,
    lit: document.querySelectorAll(".chalk-lines").length,
    unlit: [...document.querySelectorAll(".chalk-lines:not(.in), .chalk-brace:not(.in)")].length,
    outside: [...document.querySelectorAll(".chalk-brace-label b")].map((b) => b.getBoundingClientRect()).filter((r) => r.right > innerWidth || r.left < 0).length,
  }));
  assert.equal(notes.key, 6, `chalk note key at ${width}px`);
  assert.equal(notes.braces, 6, `chalk notes drawn at ${width}px`);
  assert.equal(notes.lit, 6, `chalk note highlights at ${width}px`);
  assert.equal(notes.unlit, 0, `chalk notes never drew in at ${width}px`);
  assert.equal(notes.outside, 0, `a chalk note number is off screen at ${width}px`);
  assert.deepEqual(pageErrors, []);
  await moving.close();
}

console.log("PASS: 7 guide pages, visible step numbers at 1280/1440/2400px, mobile nav & zero overflow at 320/390px, Prev/Next & history, legacy redirects, unified Reference layout, the playable coffee-order board on page 5 (guard, refusals, skip ahead, the real 2:00 timer), Playground, and chalkboard-theme isolation.");
} finally {
  await browser.close();
}
