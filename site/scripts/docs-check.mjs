// Browser check for the traditional multi-page docs site. Run with utility QoS:
// PLAYWRIGHT_FROM=/path/with/playwright taskpolicy -c utility node site/scripts/docs-check.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(path.join(process.env.PLAYWRIGHT_FROM ?? process.cwd(), "package.json"));
const { chromium, webkit } = require("playwright");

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

// Zooming a diagram, and page 1's figure starting bigger. Each check opens its own pages. DOCS_ONLY=zoom,page-1
// runs just the checks whose names start with those, each said to pass or fail (to see them fail on an older
// deploy), and nothing else.
const freshPage = async (options = {}, target = "/", engine = browser) => {
  const p = await engine.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", ...options });
  p.on("pageerror", (error) => errors.push(error.message));
  await p.goto(`${base}${target}`);
  await p.locator(".doc-figure .mv-map").first().waitFor();
  await p.locator(".doc-figure").first().scrollIntoViewIfNeeded();
  await p.waitForTimeout(400);
  return p;
};
/** A spot on the first diagram's dotted board, clear of states, arrows, names and buttons. */
const boardSpot = (p) =>
  p.locator(".doc-figure .mv-diagram").first().evaluate((board) => {
    const r = board.getBoundingClientRect();
    for (let fy = 0.08; fy < 0.95; fy += 0.04)
      for (let fx = 0.3; fx < 0.8; fx += 0.03) {
        const [x, y] = [r.x + r.width * fx, r.y + r.height * fy];
        const el = document.elementFromPoint(x, y);
        if (el?.closest(".mv-diagram") === board && !el.closest(".mv-state, .mv-edge, .mv-label-pill, .mv-door, .mv-float, .mv-recentre")) return { x: Math.round(x), y: Math.round(y) };
      }
    return null;
  });
/** The first figure, its drawing, what follows it on the page, and the page's scroll. */
const seen = (p) =>
  p.evaluate(() => {
    const fig = document.querySelector(".doc-figure");
    const svg = fig.querySelector(".mv-map").getBoundingClientRect();
    const box = fig.getBoundingClientRect();
    return {
      x: svg.x, y: svg.y, w: svg.width, h: svg.height,
      figW: box.width, figH: box.height, after: fig.nextElementSibling.getBoundingClientRect().y - box.y,
      scrollY, recentre: !!fig.querySelector(".mv-recentre"), pageZoom: visualViewport.scale,
    };
  });
/** Where a point in the window sits on the drawing, as shares of its width and height. */
const onDrawing = (at, d) => ({ fx: (at.x - d.x) / d.w, fy: (at.y - d.y) / d.h });
const moveOnto = async (p, at) => {
  await p.mouse.move(at.x - 14, at.y - 8);
  await p.mouse.move(at.x, at.y, { steps: 4 });
};
const roll = async (p, dy, times = 1) => {
  for (let i = 0; i < times; i++) {
    await p.mouse.wheel(0, dy);
    await p.waitForTimeout(40);
  }
  await p.waitForTimeout(300);
};
/** A page with the pointer resting on page 1's board but never moved over it: the page was scrolled under it. */
const underStillPointer = async () => {
  const p = await freshPage();
  const at = await boardSpot(p);
  await p.evaluate(() => scrollBy(0, -260));
  await p.waitForTimeout(150);
  await p.mouse.move(at.x, at.y, { steps: 3 });
  await roll(p, 260);
  const over = await p.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest(".doc-figure .mv-diagram"), at);
  assert.ok(over, "the page didn't scroll page 1's board under the pointer");
  return { p, at };
};
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} vs ${b}`);
const fresh = {
  "page-1: the overview starts wider at 1440px with its hint showing, and keeps the column's width at 390px": async () => {
    for (const width of [1440, 1280, 1920, 2400]) {
      const p = await freshPage({ viewport: { width, height: 1000 } });
      await p.waitForTimeout(500);
      const m = await p.evaluate(() => {
        const fig = document.querySelector(".doc-figure");
        const prose = fig.parentElement;
        const css = getComputedStyle(prose);
        const column = prose.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
        const box = fig.getBoundingClientRect();
        const hint = fig.querySelector(".chalk-pointer");
        const words = hint.querySelector("span").getBoundingClientRect();
        return {
          column, figW: box.width, figRight: box.right, drawW: fig.querySelector(".mv-map").getBoundingClientRect().width,
          boardRight: fig.closest(".board-surface").getBoundingClientRect().right, page: document.documentElement.scrollWidth,
          hint: { opacity: getComputedStyle(hint).opacity, l: words.left, r: words.right, t: words.top, b: words.bottom, inside: words.top < box.bottom && words.bottom > box.top && words.left < box.right && words.right > box.left },
        };
      });
      if (width === 1440) {
        assert.ok(m.figW >= m.column * 1.25, `page 1's figure isn't wider than its column at rest at 1440px (${m.figW} for a ${m.column}px column)`);
        assert.ok(m.drawW >= m.column * 1.25, `page 1's drawing didn't grow with its figure at 1440px (${m.drawW}px)`);
      }
      assert.ok(m.figRight <= m.boardRight - 28 + 1, `page 1's figure runs past the board's edge at ${width}px (${m.figRight} > ${m.boardRight - 28})`);
      assert.ok(m.page <= width, `page 1 scrolls sideways at ${width}px`);
      assert.equal(m.hint.opacity, "1", `page 1's hint is hidden at rest at ${width}px`);
      assert.ok(!m.hint.inside && m.hint.l >= 0 && m.hint.r <= m.boardRight && m.hint.t >= 0, `page 1's hint is covered or off the board at ${width}px (${JSON.stringify(m.hint)})`);
      await p.close();
    }
    // A phone has no open board beside the column: there the figure is the column's width, as it always was.
    const p = await freshPage({ viewport: { width: 390, height: 844 } });
    const m = await p.evaluate(() => {
      const fig = document.querySelector(".doc-figure");
      const prose = fig.parentElement;
      const css = getComputedStyle(prose);
      return { column: prose.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight), figW: fig.getBoundingClientRect().width, page: document.documentElement.scrollWidth };
    });
    near(m.figW, m.column, 1, "page 1's figure at 390px should be its column's width");
    assert.ok(m.page <= 390, "page 1 scrolls sideways at 390px");
    await p.close();
  },
  "zoom: the wheel zooms an armed board about the pointer, and nothing around it moves": async () => {
    const p = await freshPage();
    const at = await boardSpot(p);
    const rest = await seen(p);
    await moveOnto(p, at);
    const steps = [];
    for (let i = 0; i < 4; i++) {
      await roll(p, -100);
      steps.push(await seen(p));
    }
    const zoomed = steps[steps.length - 1];
    assert.ok(zoomed.w > rest.w * 1.5, `the wheel didn't zoom page 1's diagram (${rest.w} -> ${zoomed.w})`);
    near(zoomed.scrollY, rest.scrollY, 0, "the wheel scrolled the page as it zoomed");
    const [was, now] = [onDrawing(at, rest), onDrawing(at, zoomed)];
    near(now.fx * zoomed.w, was.fx * zoomed.w, 2, "the point under the pointer moved across as it zoomed (px)");
    near(now.fy * zoomed.h, was.fy * zoomed.h, 2, "the point under the pointer moved down as it zoomed (px)");
    for (const step of steps) {
      near(step.figW, rest.figW, 0.5, "the figure's width changed as it zoomed");
      near(step.figH, rest.figH, 0.5, "the figure's height changed as it zoomed");
      near(step.after, rest.after, 0.5, "what follows the figure moved as it zoomed");
    }
    assert.ok(zoomed.recentre, "Back to the middle should show once zoomed");
    await p.screenshot({ path: `${output}/zoom-wheel-in.png` });
    // Out again past where it started: smaller than at rest.
    await roll(p, 100, 6);
    assert.ok((await seen(p)).w < rest.w * 0.95, "the wheel didn't zoom page 1's diagram out");
    await p.close();
  },
  "zoom: a wheel over a board the page scrolled under a still pointer scrolls the page, until the pointer moves": async () => {
    const { p, at } = await underStillPointer();
    await p.waitForTimeout(700);
    const before = await seen(p);
    await roll(p, 120);
    const after = await seen(p);
    assert.ok(after.scrollY > before.scrollY + 60, `the wheel didn't scroll the page over a board it slid under (${before.scrollY} -> ${after.scrollY})`);
    near(after.w, before.w, 0.5, "a wheel zoomed a board the page slid under a still pointer");
    // Moving onto it arms it at once.
    const spot = await boardSpot(p);
    await moveOnto(p, spot);
    await roll(p, -100, 2);
    const armed = await seen(p);
    assert.ok(armed.w > after.w * 1.2, `moving onto the board didn't arm the wheel (${after.w} -> ${armed.w})`);
    near(armed.scrollY, after.scrollY, 0, "the page scrolled while the armed board zoomed");
    void at;
    await p.close();
  },
  "zoom: a trackpad pinch (ctrl+wheel) zooms even when the board isn't armed": async () => {
    const { p } = await underStillPointer();
    const before = await seen(p);
    await p.keyboard.down("Control");
    for (let i = 0; i < 6; i++) await p.mouse.wheel(0, -12);
    await p.keyboard.up("Control");
    await p.waitForTimeout(300);
    const after = await seen(p);
    assert.ok(after.w > before.w * 1.3, `a pinch didn't zoom page 1's diagram (${before.w} -> ${after.w})`);
    near(after.scrollY, before.scrollY, 0, "a pinch scrolled the page");
    near(after.pageZoom, 1, 0, "a pinch zoomed the page");
    await p.close();
  },
  "zoom: it stops at about 3x and half, swallowing the wheel there": async () => {
    const p = await freshPage();
    const at = await boardSpot(p);
    const rest = await seen(p);
    await moveOnto(p, at);
    await roll(p, -100, 25);
    const most = await seen(p);
    assert.ok(most.w > rest.w * 2.5 && most.w <= rest.w * 3.01, `the most it zooms in should be about 3x (${rest.w} -> ${most.w})`);
    await roll(p, -100, 3);
    const past = await seen(p);
    near(past.w, most.w, 0.5, "it zoomed past its most");
    near(past.scrollY, rest.scrollY, 0, "the wheel at the most zoom scrolled the page");
    await p.screenshot({ path: `${output}/zoom-most.png` });
    await roll(p, 100, 40);
    const least = await seen(p);
    near(least.w, rest.w * 0.5, 1, "the least it zooms out should be half");
    near(least.scrollY, rest.scrollY, 0, "the wheel at the least zoom scrolled the page");
    await p.close();
  },
  "zoom: a drag moves a zoomed drawing as far as the pointer, and Back to the middle puts it back": async () => {
    const p = await freshPage();
    const at = await boardSpot(p);
    const rest = await seen(p);
    await moveOnto(p, at);
    await roll(p, -100, 4);
    const zoomed = await seen(p);
    assert.ok(zoomed.w > rest.w * 1.5, `the wheel didn't zoom page 1's diagram (${rest.w} -> ${zoomed.w})`);
    const from = await boardSpot(p);
    await p.mouse.move(from.x, from.y);
    await p.mouse.down();
    await p.mouse.move(from.x - 73, from.y + 31, { steps: 8 });
    await p.mouse.up();
    await p.waitForTimeout(300);
    const dragged = await seen(p);
    near(dragged.x - zoomed.x, -73, 1, "a zoomed drawing moved across by more or less than the pointer");
    near(dragged.y - zoomed.y, 31, 1, "a zoomed drawing moved down by more or less than the pointer");
    await p.locator(".doc-figure .mv-recentre").click();
    await p.waitForTimeout(400);
    const back = await seen(p);
    for (const key of ["x", "y", "w", "h", "figW", "figH"]) near(back[key], rest[key], 0.5, `Back to the middle didn't put ${key} back`);
    assert.equal(back.recentre, false, "Back to the middle still shows at rest");
    await p.close();
  },
  "zoom: two fingers on a touch screen pinch the drawing and move it, one finger scrolls the page": async () => {
    const p = await freshPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    const cdp = await p.context().newCDPSession(p);
    const touch = (type, points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x: Math.round(x), y: Math.round(y), id })) });
    const fig = await p.locator(".doc-figure .mv-diagram").first().boundingBox();
    const [cx, cy] = [fig.x + fig.width / 2, fig.y + fig.height / 2];
    const rest = await seen(p);
    await touch("touchStart", [[cx - 30, cy], [cx + 30, cy]]);
    for (let i = 1; i <= 6; i++) {
      await touch("touchMove", [[cx - 30 - i * 5, cy], [cx + 30 + i * 5, cy]]);
      await p.waitForTimeout(20);
    }
    const pinched = await seen(p);
    assert.ok(pinched.w > rest.w * 1.6, `two fingers didn't zoom page 1's diagram (${rest.w} -> ${pinched.w})`);
    near(pinched.pageZoom, 1, 0, "two fingers on the board zoomed the page");
    near(pinched.scrollY, rest.scrollY, 0, "two fingers on the board scrolled the page");
    // Both fingers move together: the drawing goes with them.
    for (let i = 1; i <= 4; i++) {
      await touch("touchMove", [[cx - 60 + i * 10, cy + i * 5], [cx + 60 + i * 10, cy + i * 5]]);
      await p.waitForTimeout(20);
    }
    const moved = await seen(p);
    near(moved.x - pinched.x, 40, 2, "two fingers moving together didn't move the drawing across with them");
    near(moved.y - pinched.y, 20, 2, "two fingers moving together didn't move the drawing down with them");
    await touch("touchEnd", []);
    await p.waitForTimeout(300);
    // One finger lifted mid-pinch and the other moving on is no drag. CDP can't lift one finger of two, so the
    // browser's touch events are dispatched as it would send them.
    const fingers = (steps) =>
      p.evaluate(([x, y, steps]) => {
        const target = document.querySelector(".doc-figure .mv-map");
        const finger = ([id, dx]) => new Touch({ identifier: id, target, clientX: x + dx, clientY: y });
        for (const [type, touches, changed] of steps) target.dispatchEvent(new TouchEvent(type, { bubbles: true, cancelable: true, touches: touches.map(finger), targetTouches: touches.map(finger), changedTouches: changed.map(finger) }));
      }, [cx, cy, steps]);
    await fingers([
      ["touchstart", [[1, -30], [2, 30]], [[1, -30], [2, 30]]],
      ["touchmove", [[1, -40], [2, 40]], [[1, -40], [2, 40]]],
      ["touchend", [[1, -40]], [[2, 40]]],
    ]);
    await p.waitForTimeout(300);
    const lifted = await seen(p);
    assert.ok(lifted.w > moved.w * 1.1, `a two-finger pinch didn't zoom (${moved.w} -> ${lifted.w})`);
    await fingers([1, 2, 3, 4].map((i) => ["touchmove", [[1, -40 + i * 15]], [[1, -40 + i * 15]]]).concat([["touchend", [], [[1, 20]]]]));
    await p.waitForTimeout(300);
    const still = await seen(p);
    near(still.x, lifted.x, 0.5, "a pinch that ended with one finger down dragged the drawing");
    near(still.w, lifted.w, 0.5, "a pinch that ended with one finger down kept zooming");
    // One finger on the board scrolls the page, as anywhere else.
    await p.waitForTimeout(300);
    await touch("touchStart", [[cx, cy]]);
    for (let i = 1; i <= 10; i++) {
      await touch("touchMove", [[cx, cy - i * 20]]);
      await p.waitForTimeout(16);
    }
    await touch("touchEnd", []);
    await p.waitForTimeout(500);
    const scrolled = await seen(p);
    assert.ok(scrolled.scrollY > lifted.scrollY + 80, `one finger on the board didn't scroll the page (${lifted.scrollY} -> ${scrolled.scrollY})`);
    near(scrolled.w, lifted.w, 0.5, "one finger on the board zoomed the drawing");
    near(scrolled.pageZoom, 1, 0, "the page zoomed");
    await p.close();
  },
  "zoom: WebKit zooms with the wheel and with Safari's gesture events (synthetic)": async () => {
    const engine = await webkit.launch();
    try {
      const p = await freshPage({}, "/", engine);
      const at = await boardSpot(p);
      const rest = await seen(p);
      await moveOnto(p, at);
      await roll(p, -100, 3);
      const wheeled = await seen(p);
      assert.ok(wheeled.w > rest.w * 1.3, `the wheel didn't zoom page 1's diagram in WebKit (${rest.w} -> ${wheeled.w})`);
      near(wheeled.scrollY, rest.scrollY, 0, "the wheel scrolled the page in WebKit as it zoomed");
      await p.locator(".doc-figure .mv-recentre").click();
      await p.waitForTimeout(400);
      // Playwright can't pinch Safari's trackpad, which sends gesture events with a scale: dispatched here as Safari would.
      const prevented = await p.evaluate(({ x, y }) => {
        const board = document.querySelector(".doc-figure .mv-diagram");
        const fire = (type, scale) => {
          const event = new Event(type, { bubbles: true, cancelable: true });
          for (const [key, value] of Object.entries({ scale, clientX: x, clientY: y })) Object.defineProperty(event, key, { value });
          board.dispatchEvent(event);
          return event.defaultPrevented;
        };
        return [fire("gesturestart", 1), fire("gesturechange", 1.4), fire("gesturechange", 2), fire("gestureend", 2)];
      }, at);
      await p.waitForTimeout(300);
      const pinched = await seen(p);
      assert.deepEqual(prevented, [true, true, true, true], "Safari's gesture events over the board should be kept from zooming the page");
      near(pinched.w, rest.w * 2, 2, "Safari's gesture events didn't zoom the drawing 2x");
      const [was, now] = [onDrawing(at, rest), onDrawing(at, pinched)];
      near(now.fx * pinched.w, was.fx * pinched.w, 2, "the point under a Safari pinch moved across (px)");
      await p.close();
    } finally {
      await engine.close();
    }
  },
};

const only = process.env.DOCS_ONLY?.split(",").filter(Boolean);
if (only) {
  let failed = 0;
  for (const [name, check] of Object.entries(fresh)) {
    if (!only.some((prefix) => name.startsWith(prefix))) continue;
    try {
      await check();
      console.log(`pass  ${name}`);
    } catch (error) {
      failed++;
      console.log(`FAIL  ${name}\n      ${error.message.split("\n")[0]}`);
    }
  }
  await browser.close();
  process.exit(failed ? 1 : 0);
}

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
      // The playable board follows the real order rules: the tea example's manifest and sugar limit.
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
      for (const sugars of [1, 2, 3, 4]) {
        await label("ADD_SUGAR").click();
        await page.waitForFunction((n) => document.querySelector(".board-sub")?.textContent === `sugars: ${n}`, sugars);
      }
      await label("ADD_SUGAR").click();
      await said("GUARD_BLOCKED");
      assert.match(await readout.textContent(), /That's already four sugars\./);
      await page.locator(".doc-figure:has(.board)").screenshot({ path: `${output}/board-refused-fifth-sugar.png` });
      await label("START").click();
      await said('to: "steeping"');
      assert.match(await readout.textContent(), /madeBy: "Sam"/);
      await label("CANCEL").click();
      await said("CANCEL isn't possible while steeping. It's possible from waiting.");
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
      await label("ADD_SUGAR").click();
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
    await board.locator('.board-label[aria-label="Send ADD_SUGAR"]').click();
    await board.clock.runFor(500);
    await board.waitForFunction(() => document.querySelector(".board-sub")?.textContent === "sugars: 1");
    // The real two minutes, as m:ss, counting down.
    await board.clock.runFor(2000);
    assert.match(await board.locator(".board-clock").textContent(), /^1:5\d$/);
    await board.setViewportSize({ width: 844, height: 390 });
    await board.clock.runFor(500);
    assert.equal(await board.locator(".board-sub").textContent(), "sugars: 1", "rotating the phone reset the board");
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

  // Hovering a state expands a figure horizontally into the open right chalkboard margin (page 2's, which starts at
  // the column's width), fading out the margin note, keeping Cold unclipped, and collapsing back at rest. Page 1's
  // starts wide already: opening Cold there never narrows it, never runs it off the board, and never clips Cold.
  for (const target of ["/guide/states", "/"]) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}${target}`);
    await page.locator(".doc-figure").scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const restW = Math.round((await page.locator(".doc-figure").boundingBox()).width);
    const tBox = await page.locator(".doc-figure .mv-state[data-kind='cold']").boundingBox();
    await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 4 });
    await page.waitForFunction(() => document.querySelector(".doc-figure .mv-state.open"));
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
    if (target === "/") assert.ok(openMeasure.figW >= restW, `page 1's figure narrowed as Cold opened (rest ${restW}, open ${openMeasure.figW})`);
    else assert.ok(openMeasure.figW > restW + 80, `expected figure to widen on hover (rest ${restW}, open ${openMeasure.figW})`);
    assert.ok(openMeasure.figRight <= openMeasure.boardRight - 10, `expanded figure overflowed board (${openMeasure.figRight} > ${openMeasure.boardRight})`);
    assert.ok(openMeasure.openRight <= openMeasure.figRight - 4, `opened Cold clipped on right (${openMeasure.openRight} > ${openMeasure.figRight})`);
    if (openMeasure.figW > restW) assert.equal(openMeasure.pointerOpacity ?? "0", "0", "margin note should fade out while figure expands right");
    if (target === "/") await shot("page-1-expanded-x-desktop");
    // Moving away collapses the figure back to its rest width cleanly.
    await page.mouse.move(20, 20, { steps: 4 });
    await page.waitForFunction(() => !document.querySelector(".doc-figure .mv-state.open"));
    await page.waitForTimeout(300);
    const backW = Math.round((await page.locator(".doc-figure").boundingBox()).width);
    assert.equal(backW, restW, `expected figure to return to ${restW}px, got ${backW}px`);
  }

  // Panning page 1's figure ends wherever the button comes up: below it, beside it, after a drag whose very first
  // move leaves the figure, outside the window (a move arrives with no button held, and no release), and when the
  // window loses focus. Afterwards the drawing stays put as the pointer comes back over it with no button held.
  {
    const pans = (p) => p.evaluate(() => {
      const d = document.querySelector(".doc-figure .mv-diagram");
      return { x: d.style.getPropertyValue("--pan-x"), y: d.style.getPropertyValue("--pan-y"), panning: d.classList.contains("panning") };
    });
    const backgroundSpot = (p) => p.locator(".doc-figure").first().evaluate((fig) => {
      const r = fig.getBoundingClientRect();
      for (let fy = 0.1; fy < 0.95; fy += 0.05)
        for (let fx = 0.05; fx < 0.95; fx += 0.05) {
          const [x, y] = [r.x + r.width * fx, r.y + r.height * fy];
          const el = document.elementFromPoint(x, y);
          if (el?.closest(".mv-diagram") && !el.closest(".mv-state, .mv-edge, .mv-label-pill, .mv-door, .mv-float, .mv-recentre")) return { x, y };
        }
      return null;
    });
    const ways = {
      "released below it": async (p, box, at) => {
        await p.mouse.move(at.x + 20, at.y + 20, { steps: 4 });
        await p.mouse.move(at.x + 20, box.y + box.height + 80, { steps: 8 });
        await p.mouse.up();
      },
      "released beside it": async (p, box, at) => {
        await p.mouse.move(at.x + 20, at.y, { steps: 4 });
        await p.mouse.move(box.x + box.width + 60, at.y, { steps: 8 });
        await p.mouse.up();
      },
      "first move already outside it": async (p, box) => {
        await p.mouse.move(box.x + box.width + 150, box.y + box.height + 150, { steps: 1 });
        await p.mouse.up();
      },
      "released outside the window": async (p, box, at, cdp) => {
        await p.mouse.move(at.x + 20, at.y + 20, { steps: 4 });
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(at.x + 60), y: Math.round(at.y + 30), button: "none", buttons: 0 });
        return true;
      },
      "window lost focus": async (p, box, at) => {
        await p.mouse.move(at.x + 20, at.y + 20, { steps: 4 });
        await p.evaluate(() => dispatchEvent(new Event("blur")));
        return true;
      },
    };
    for (const [way, act] of Object.entries(ways)) {
      const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
      p.on("pageerror", (error) => errors.push(error.message));
      await p.goto(base);
      await p.locator(".doc-figure").first().scrollIntoViewIfNeeded();
      await p.waitForTimeout(300);
      const box = await p.locator(".doc-figure").first().boundingBox();
      const at = await backgroundSpot(p);
      assert.ok(at, "no background spot to drag page 1's figure by");
      const cdp = await p.context().newCDPSession(p);
      await p.mouse.move(at.x, at.y);
      await p.mouse.down();
      // Where the release never reached the page, Playwright's mouse still has the button down: move by CDP.
      const noRelease = await act(p, box, at, cdp);
      const hover = async (x, y) => {
        if (!noRelease) return p.mouse.move(x, y, { steps: 5 });
        for (let i = 1; i <= 5; i++) await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(x - 10 + 2 * i), y: Math.round(y), button: "none", buttons: 0 });
      };
      const ended = await pans(p);
      await hover(at.x + 30, at.y + 20);
      await hover(at.x - 40, at.y - 10);
      const after = await pans(p);
      assert.equal(ended.panning, false, `page 1's figure still panning after the drag was ${way}`);
      assert.deepEqual(after, ended, `page 1's figure followed a pointer with no button held after the drag was ${way}`);
      await p.close();
    }
    // A press that doesn't move is still a click that lets the pinned states go; the click that ends a drag isn't.
    const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    await p.goto(base);
    await p.locator(".doc-figure").first().scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    await p.locator(".doc-figure .mv-state[data-kind='steeping']").click();
    await p.waitForSelector(".doc-figure .mv-state.picked");
    await p.waitForTimeout(400);
    const at = await backgroundSpot(p);
    await p.mouse.move(at.x, at.y);
    await p.mouse.down();
    await p.mouse.move(at.x + 40, at.y + 10, { steps: 5 });
    await p.mouse.up();
    assert.equal(await p.locator(".doc-figure .mv-state.picked").count(), 1, "the click that ends a drag let the pinned state go");
    const still = await backgroundSpot(p);
    await p.mouse.click(still.x, still.y);
    await p.waitForFunction(() => !document.querySelector(".doc-figure .mv-state.picked"));
    await p.close();
  }

  // The resize grip in the corner of every figure that holds a diagram: dragging it makes the figure and its
  // drawing bigger, never past the board's right edge; it ends wherever the button comes up; arrow keys step it;
  // a double-click puts it back; and on a phone only the height grows, with no sideways overflow.
  {
    for (const target of ["/", "/guide/states", "/guide/rules", "/guide/diagrams"]) {
      await page.goto(`${base}${target}`);
      await page.waitForSelector(".doc-figure-body");
      const grips = await page.locator(".doc-figure:has(.mv-diagram) .fig-grip[aria-label='Resize diagram']").count();
      const diagrams = await page.locator(".doc-figure:has(.mv-diagram)").count();
      assert.ok(diagrams >= 1 && grips === diagrams, `expected a resize grip on each diagram figure on ${target} (${grips}/${diagrams})`);
    }
    assert.equal(await page.locator(".doc-figure:has(.board) .fig-grip").count(), 0, "the playable board shouldn't have a resize grip");

    const measure = (p) => p.locator(".doc-figure").first().evaluate((fig) => {
      const r = fig.getBoundingClientRect();
      const d = fig.querySelector(".mv-drawing").getBoundingClientRect();
      const b = fig.closest(".board-surface").getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), drawW: Math.round(d.width), drawH: Math.round(d.height), boardRight: Math.round(b.right), page: document.documentElement.scrollWidth, inner: innerWidth };
    });
    const dragGrip = async (p, dx, dy) => {
      await p.locator(".doc-figure .fig-grip").first().scrollIntoViewIfNeeded();
      const g = await p.locator(".doc-figure .fig-grip").first().boundingBox();
      const [x, y] = [g.x + g.width / 2, g.y + g.height / 2];
      await p.mouse.move(x, y);
      await p.mouse.down();
      await p.mouse.move(x + dx, y + dy, { steps: 8 });
      await p.mouse.up();
      await p.waitForTimeout(250);
    };

    // Page 1's figure starts as wide as the board allows at 1440px: the grip makes it taller, never narrower than
    // that, and a double-click or Home puts it back to that.
    {
      const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
      p.on("pageerror", (error) => errors.push(error.message));
      await p.goto(base);
      await p.locator(".doc-figure").first().scrollIntoViewIfNeeded();
      await p.waitForTimeout(300);
      const rest = await measure(p);
      await dragGrip(p, 160, 120);
      const some = await measure(p);
      assert.ok(some.w >= rest.w && some.h > rest.h + 80, `dragging page 1's grip didn't grow its figure (${JSON.stringify(rest)} -> ${JSON.stringify(some)})`);
      assert.ok(some.right <= some.boardRight - 28 + 1, `page 1's figure ran off the board (${some.right} > ${some.boardRight - 28})`);
      await p.evaluate(() => scrollBy(0, document.querySelector(".doc-figure").getBoundingClientRect().top - 60));
      const g = await p.locator(".doc-figure .fig-grip").first().boundingBox();
      await dragGrip(p, 20 - g.x, 30 - g.y);
      const least = await measure(p);
      assert.ok(Math.abs(least.w - rest.w) <= 1 && Math.abs(least.h - rest.h) <= 2, `page 1's figure shrank below its rest size (${JSON.stringify(rest)} -> ${JSON.stringify(least)})`);
      await dragGrip(p, 100, 100);
      await p.locator(".doc-figure .fig-grip").first().dblclick();
      await p.waitForTimeout(250);
      const back = await measure(p);
      assert.ok(Math.abs(back.w - rest.w) <= 1 && Math.abs(back.h - rest.h) <= 2, `double-click didn't put page 1's figure back (${JSON.stringify(rest)} -> ${JSON.stringify(back)})`);
      await p.locator(".doc-figure .fig-grip").first().focus();
      await p.keyboard.press("ArrowDown");
      await p.keyboard.press("Home");
      await p.waitForTimeout(250);
      const home = await measure(p);
      assert.ok(Math.abs(home.w - rest.w) <= 1 && Math.abs(home.h - rest.h) <= 2, `Home didn't put page 1's figure back (${JSON.stringify(rest)} -> ${JSON.stringify(home)})`);
      await p.close();
    }

    // The rest on page 2's figure, which starts at the column's width.
    const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    p.on("pageerror", (error) => errors.push(error.message));
    await p.goto(`${base}/guide/states`);
    await p.locator(".doc-figure").first().scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    const rest = await measure(p);
    await dragGrip(p, 160, 120);
    const some = await measure(p);
    assert.ok(some.w > rest.w + 100 && some.h > rest.h + 80, `dragging the grip didn't grow the figure (${JSON.stringify(rest)} -> ${JSON.stringify(some)})`);
    assert.ok(some.drawW > rest.drawW + 60 && some.drawH > rest.drawH + 15, `the drawing didn't grow with its figure (${JSON.stringify(rest)} -> ${JSON.stringify(some)})`);
    await p.screenshot({ path: `${output}/page-2-figure-resized.png` });
    await dragGrip(p, 2000, 2000);
    const most = await measure(p);
    assert.ok(most.right <= most.boardRight - 10, `a resized figure ran off the board (${most.right} > ${most.boardRight})`);
    assert.ok(most.h <= Math.round(1000 * 0.85) + 2, `a resized figure grew past the tallest (${most.h})`);
    assert.ok(most.page <= most.inner, `resizing made the page scroll sideways (${most.page} > ${most.inner})`);
    // Never smaller than at rest.
    {
      // Up and left past its top left corner (kept inside the window, where the pointer's moves are seen).
      await p.evaluate(() => scrollBy(0, document.querySelector(".doc-figure").getBoundingClientRect().top - 60));
      const g = await p.locator(".doc-figure .fig-grip").first().boundingBox();
      await dragGrip(p, 20 - g.x, 30 - g.y);
    }
    const least = await measure(p);
    assert.ok(Math.abs(least.w - rest.w) <= 1 && Math.abs(least.h - rest.h) <= 2, `a figure shrank below its rest size (${JSON.stringify(rest)} -> ${JSON.stringify(least)})`);
    // A resize whose release never reaches the page ends on the next move with no button held.
    {
      const g = await p.locator(".doc-figure .fig-grip").first().boundingBox();
      const cdp = await p.context().newCDPSession(p);
      await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await p.mouse.down();
      await p.mouse.move(g.x + 80, g.y + 60, { steps: 4 });
      const held = await measure(p);
      for (const [dx, dy] of [[140, 120], [220, 200], [260, 240]])
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(g.x + dx), y: Math.round(g.y + dy), button: "none", buttons: 0 });
      await p.waitForTimeout(150);
      const after = await measure(p);
      assert.deepEqual([after.w, after.h], [held.w, held.h], "a resize kept following a pointer with no button held");
      assert.equal(await p.locator(".doc-figure.resizing").count(), 0, "the figure still looks mid-resize");
      await cdp.detach();
      await p.mouse.up();
    }
    // Double-click puts it back.
    await p.locator(".doc-figure .fig-grip").first().dblclick();
    await p.waitForTimeout(250);
    const back = await measure(p);
    assert.ok(Math.abs(back.w - rest.w) <= 1 && Math.abs(back.h - rest.h) <= 2, `double-click didn't put the figure back (${JSON.stringify(rest)} -> ${JSON.stringify(back)})`);
    // Arrow keys step it.
    await p.locator(".doc-figure .fig-grip").first().focus();
    await p.keyboard.press("ArrowRight");
    await p.keyboard.press("ArrowDown");
    const keyed = await measure(p);
    assert.ok(keyed.w > rest.w && keyed.h > rest.h, `arrow keys didn't resize the figure (${JSON.stringify(rest)} -> ${JSON.stringify(keyed)})`);
    await p.close();

    // A phone: no room to the right, so only the height grows, and the page never scrolls sideways.
    const phone = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: false });
    phone.on("pageerror", (error) => errors.push(error.message));
    await phone.goto(base);
    await phone.locator(".doc-figure").first().scrollIntoViewIfNeeded();
    await phone.waitForTimeout(300);
    const small = await measure(phone);
    await dragGrip(phone, 200, 200);
    const tall = await measure(phone);
    assert.equal(tall.w, small.w, `a figure on a phone grew sideways (${small.w} -> ${tall.w})`);
    assert.ok(tall.h > small.h + 100, `a figure on a phone didn't grow taller (${small.h} -> ${tall.h})`);
    assert.ok(tall.page <= tall.inner, `resizing on a phone made the page scroll sideways (${tall.page} > ${tall.inner})`);
    await phone.close();
  }

  // Page 2 opens with a chalk sketch of the tea order's journey: one image to a screen reader, all six states named
  // and the three waits marked, and on a phone it restacks rather than running off the side or shrinking.
  for (const width of [1440, 390, 320]) {
    const p = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    p.on("pageerror", (error) => errors.push(error.message));
    await p.goto(`${base}/guide/states`);
    const story = p.locator(".prose .order-story[role='img']");
    await story.waitFor();
    await p.evaluate(() => document.fonts.ready);
    assert.match(await story.getAttribute("aria-label"), /waiting.*steeping.*ready.*collected.*refunded.*cold/s, "the sketch needs a sentence for screen readers");
    const seen = await story.evaluate((el) => {
      const shown = [...el.querySelectorAll("svg")].find((svg) => getComputedStyle(svg).display !== "none");
      const text = (selector) => [...shown.querySelectorAll(selector)].map((t) => t.textContent);
      const rects = [...shown.querySelectorAll("text")].map((t) => t.getBoundingClientRect());
      return {
        names: text(".story-name").sort(),
        waits: text(".story-wait").sort(),
        hidden: shown.getAttribute("aria-hidden"),
        outside: rects.filter((r) => r.left < 0 || r.right > innerWidth).length,
        smallest: Math.min(...[...shown.querySelectorAll(".story-name")].map((t) => t.getBoundingClientRect().height)),
        page: document.documentElement.scrollWidth,
      };
    });
    assert.deepEqual(seen.names, ["cold", "collected", "ready", "refunded", "steeping", "waiting"], `the sketch's state names at ${width}px`);
    assert.deepEqual(seen.waits, ["15 min", "2 min", "3 min"], `the sketch's waits at ${width}px`);
    assert.equal(seen.hidden, "true", "the sketch's strokes should be hidden from screen readers");
    assert.equal(seen.outside, 0, `a name in the sketch is off screen at ${width}px`);
    assert.ok(seen.smallest >= 14, `the sketch's names are too small at ${width}px (${seen.smallest}px)`);
    assert.ok(seen.page <= width, `the sketch made page 2 scroll sideways at ${width}px`);
    await story.screenshot({ path: `${output}/page-2-story-${width}.png` });
    await p.close();
  }

  // Zooming a diagram (wheel, pinch, touch, WebKit) and page 1's figure starting bigger: the checks above `only`.
  for (const check of Object.values(fresh)) await check();

  // Saved localStorage preference was never clobbered by docs pages.
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("machines-viewer:settings:v1")).theme), "light");

  // Playground loads cleanly in the chalk theme.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/playground`);
  await page.locator(".playground-note").waitFor();
  assert.match(await page.locator(".playground-note").first().textContent(), /tea shop/);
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

console.log("PASS: 7 guide pages, visible step numbers at 1280/1440/2400px, mobile nav & zero overflow at 320/390px, Prev/Next & history, legacy redirects, unified Reference layout, the playable tea-order board on page 5 (guard, refusals, skip ahead, the real 2:00 timer), page 2's tea-order sketch (six states, three waits, restacked at 320/390px), diagram pans that end wherever the button comes up (below, beside, fast, outside the window, on blur), the figures' resize grip (drag, keys, double-click reset, board edge, phone height only), page 1's figure starting wider at 1440px with its hint showing (column width at 390px), diagram zoom (wheel when armed, page scroll when not, ctrl+wheel and two-finger touch pinch, one finger scrolls, 0.5x to 3x limits, drag distance when zoomed, Back to the middle, no reflow, WebKit wheel and synthetic Safari gestures), Playground, and chalkboard-theme isolation.");
} finally {
  await browser.close();
}
