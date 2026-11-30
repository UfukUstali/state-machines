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
  { n: 4, path: "/guide/wiring", heading: "Linked machines and the write guard" },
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

  // Chalkboard slate even under light OS + light localStorage.
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  assert.equal(bg, "rgb(39, 49, 46)", `expected slate body background, got ${bg}`);
  const rootTheme = await page.locator(".mv").first().getAttribute("data-theme");
  assert.equal(rootTheme, "dark");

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

    // Inline figure should render on every page.
    const figCount = await page.locator(".doc-figure").count();
    assert.ok(figCount >= 1, `expected at least one figure on page ${expected.n}`);

    if (expected.n === 1 || expected.n === 3 || expected.n === 6 || expected.n === 7) {
      await page.waitForTimeout(200);
      await shot(`page-${expected.n}-desktop`);
    }

    if (expected.n === 5) {
      // The playable board follows the real version rules.
      const readout = page.locator(".board-readout code");
      const label = (event) => page.locator(`.board-label[aria-label="Send ${event}"]`);
      await page.locator(".board").scrollIntoViewIfNeeded();
      await label("BUILD").click();
      await page.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes("NOT_ACCEPTED"));
      for (let n = 0; n < 2; n++) {
        await label("TRY_FALLBACK").click();
        await page.waitForFunction((m) => document.querySelector(".board-sub")?.textContent?.includes(m), ["fallback", "last-resort"][n]);
      }
      await label("TRY_FALLBACK").click();
      await page.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes("GUARD_BLOCKED"));
      assert.match(await readout.textContent(), /no other model left to try/);
      await label("SUCCEEDED").click();
      await page.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes('to: "ready"'));
      await label("CANCEL").click();
      await page.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes("ready is final"));
      await page.locator(".board-rub").click();
      await page.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes("watchdog armed"));
      await shot("page-5-board");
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
        }
      }
    }
  }

  // The board's watchdog keeps a real deadline through a sleeping tab, the board keeps its
  // state across the phone breakpoint, and copy only claims success when it worked.
  {
    const board = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    board.on("pageerror", (error) => errors.push(error.message));
    await board.clock.install();
    await board.goto(`${base}/guide/calling`);
    await board.locator(".board").scrollIntoViewIfNeeded();
    await board.clock.runFor(1500);
    await board.locator('.board-label[aria-label="Send TRY_FALLBACK"]').click();
    await board.clock.runFor(500);
    await board.waitForFunction(() => document.querySelector(".board-sub")?.textContent?.includes('"fallback"'));
    await board.setViewportSize({ width: 844, height: 390 });
    await board.clock.runFor(500);
    assert.match(await board.locator(".board-sub").textContent(), /"fallback"/, "rotating the phone reset the board");
    await board.clock.fastForward(21000);
    await board.clock.runFor(1000);
    await board.waitForFunction(() => document.querySelector(".board-readout code")?.textContent?.includes('to: "timedOut"'));
    await board.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) } });
      document.execCommand = () => false;
    });
    await board.locator(".code-copy").first().click();
    await board.locator(".code-copy.failed").first().waitFor();
    assert.equal(await board.locator(".code-copy").first().textContent(), "couldn't copy");
    await board.close();
  }

  // Hover stays still (no reflow/expand), click expands & multi-pins in place.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(base);
  await page.getByRole("heading", { level: 1, name: /Why state machines/ }).waitFor();
  await page.locator(".doc-figure").scrollIntoViewIfNeeded();
  await page.waitForTimeout(180);
  const beforeBoxes = await page.locator(".doc-figure .mv-state").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`;
    }),
  );
  const bBox = await page.locator(".doc-figure .mv-state[data-kind='building']").boundingBox();
  await page.mouse.move(bBox.x + bBox.width / 2, bBox.y + bBox.height / 2, { steps: 4 });
  await page.locator(".doc-figure .mv-card.tip").waitFor({ timeout: 3_000 });
  await page.waitForTimeout(250);
  assert.equal(await page.locator(".doc-figure .mv-state.open").count(), 0, "hover must not expand a state box");
  assert.ok((await page.locator(".doc-figure .mv-label-pill").count()) >= 4, "hover must light outgoing event pills");
  const afterHoverBoxes = await page.locator(".doc-figure .mv-state").evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`;
    }),
  );
  assert.deepEqual(afterHoverBoxes, beforeBoxes, "hovering a state moved boxes");
  await shot("page-1-hover-desktop");
  // Click Building -> expands in place; click Timed out -> multi-pins alongside Building.
  await page.locator(".doc-figure .mv-state[data-kind='building']").click();
  await page.waitForFunction(() => document.querySelectorAll(".doc-figure .mv-state.open").length === 1 && !document.querySelector(".doc-figure .mv-map.gliding"));
  await page.locator(".doc-figure .mv-state[data-kind='timedOut']").click();
  await page.waitForFunction(() => document.querySelectorAll(".doc-figure .mv-state.open").length === 2 && !document.querySelector(".doc-figure .mv-map.gliding"));
  // Hovering Failed while two are pinned shows tip without expanding Failed.
  await page.locator(".doc-figure .mv-state[data-kind='failed']").scrollIntoViewIfNeeded();
  const fBox = await page.locator(".doc-figure .mv-state[data-kind='failed']").boundingBox();
  await page.mouse.move(fBox.x + fBox.width / 2, fBox.y + fBox.height / 2, { steps: 4 });
  await page.locator(".doc-figure .mv-card.tip").waitFor({ timeout: 3_000 });
  await page.waitForTimeout(250);
  assert.equal(await page.locator(".doc-figure .mv-state.open").count(), 2, "hovering a 3rd state must not expand it");
  await shot("page-1-multipin-desktop");

  // Saved localStorage preference was never clobbered by docs pages.
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("machines-viewer:settings:v1")).theme), "light");

  // Playground loads cleanly in the chalk theme.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/playground`);
  await page.locator(".playground-note").waitFor();

  assert.deepEqual(errors, []);
  console.log("PASS: 7 guide pages, visible step numbers at 1280/1440/2400px, mobile nav & zero overflow at 320/390px, Prev/Next & history, legacy redirects, unified Reference layout, the playable board on page 5, Playground, and chalkboard-theme isolation.");
} finally {
  await browser.close();
}
