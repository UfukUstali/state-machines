// Browser check for the traditional multi-page docs site. Run with utility QoS:
// PLAYWRIGHT_FROM=/path/with/playwright taskpolicy -c utility node site/scripts/docs-check.mjs
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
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
  { n: 6, path: "/guide/viewer", heading: "The live viewer" },
];
const STEPS = GUIDE_PAGES.map((page) => String(page.n));
/** Page 1's made-up orders, moving through the order's states on their own. */
const ORDERS = ".doc-figure[data-figure='orders']";
/** What the orders figure shows: the count on each state, each row's name and state, and the arrow lit. */
const ordersNow = (p) =>
  p.evaluate((selector) => {
    const fig = document.querySelector(selector);
    const counts = Object.fromEntries([...fig.querySelectorAll(".mv-state")].map((state) => [state.dataset.kind, state.querySelector(".mv-count text")?.textContent ?? "0"]));
    const rows = [...fig.querySelectorAll(".orders-row")].map((row) => row.textContent);
    return { counts: JSON.stringify(counts), rows: rows.join("|"), lit: [...fig.querySelectorAll(".mv-moved")].map((g) => g.dataset.edge).join(","), flashed: fig.querySelectorAll(".orders-flash").length };
  }, ORDERS);

const executablePath = existsSync(chromium.executablePath()) ? undefined : findCachedChrome();
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const errors = [];

// The loading intro plays on every load of the site. Every page the checks open asks for none, so they meet the
// page at once; the intro's own checks open theirs with `introPage`, which lets it play.
const playsIntro = new WeakMap();
const skipIntro = (engine) => {
  const newPage = engine.newPage.bind(engine);
  playsIntro.set(engine, newPage);
  engine.newPage = async (options) => {
    const p = await newPage(options);
    await p.addInitScript(() => (window.__skipIntro = true));
    return p;
  };
  return engine;
};
skipIntro(browser);
const launchWebkit = webkit.launch.bind(webkit);
webkit.launch = async (options) => skipIntro(await launchWebkit(options));
/** A page whose loads play the intro, each watched from before the page's first script. */
const introPage = async (options = {}, engine = browser) => {
  const p = await playsIntro.get(engine)({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference", ...options });
  p.on("pageerror", (error) => errors.push(error.message));
  await p.addInitScript(() => {
    const seen = (window.__intro = { at: null, gone: null, again: false, pageFirst: false, first: null, white: 0, looks: 0 });
    // How much of the screen the intro whitens, 0 to 1, about ten times a second: its dust's share of the screen,
    // and any other layer of its that lies over the whole screen, by its opacity. The bare board isn't white.
    let small;
    const whiteness = (intro) => {
      let white = 0;
      for (const layer of intro.children) {
        const { width, height } = layer.getBoundingClientRect();
        if (layer.classList.contains("intro-cover") || width < innerWidth || height < innerHeight) continue;
        if (!(layer instanceof HTMLCanvasElement)) {
          white += +getComputedStyle(layer).opacity;
          continue;
        }
        small ??= Object.assign(document.createElement("canvas"), { width: 64, height: 40 }).getContext("2d", { willReadFrequently: true });
        if (!small || !layer.width) continue;
        small.clearRect(0, 0, 64, 40);
        small.drawImage(layer, 0, 0, 64, 40);
        const { data } = small.getImageData(0, 0, 64, 40);
        let alpha = 0;
        for (let i = 3; i < data.length; i += 4) alpha += data[i];
        white += alpha / 255 / (64 * 40);
      }
      return white;
    };
    setInterval(() => {
      const intro = document.querySelector(".intro");
      if (!intro) return;
      seen.looks++;
      seen.white = Math.max(seen.white, whiteness(intro));
    }, 90);
    new MutationObserver(() => {
      const intro = document.querySelector(".intro");
      if (!intro && !seen.at && document.querySelector(".site h1")) seen.pageFirst = true;
      if (intro && seen.gone !== null) seen.again = true;
      if (intro && !seen.at) {
        seen.at = performance.now();
        const style = getComputedStyle(intro);
        seen.first = {
          heading: document.querySelector(".site h1")?.textContent ?? null,
          cover: getComputedStyle(intro.querySelector(".intro-cover")).opacity,
          hidden: intro.getAttribute("aria-hidden"),
          position: style.position,
          pointer: style.pointerEvents,
          focusable: intro.querySelectorAll("a, button, input, [tabindex]").length,
        };
      }
      if (!intro && seen.at && seen.gone === null) seen.gone = performance.now();
    }).observe(document, { childList: true, subtree: true });
  });
  return p;
};
const introNow = (p) => p.evaluate(() => ({ ...window.__intro, there: !!document.querySelector(".intro") }));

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

// The Examples pages: the gallery's cards, and each example's page. As src/examples/scenarios.ts lists them.
const GITHUB = "https://github.com/convex/state-machines";
const BRANCH = "deadline-timers";
const EXAMPLES = [
  { id: "tea", name: "Tea order", folder: "examples/tea", machines: ["order"] },
  { id: "subscription", name: "SaaS subscription", folder: "examples/business/convex/subscription", machines: ["subscription"] },
  { id: "order", name: "E-commerce order", folder: "examples/business/convex/order", machines: ["payment", "fulfillment"] },
  { id: "jobs", name: "AI generation jobs", folder: "examples/business/convex/job", machines: ["job"] },
  { id: "lobby", name: "Game lobby and match", folder: "examples/coordination/convex/lobby", machines: ["match", "player"] },
];
/** Every card scrolled past, so each draws its picture, and back to the top. */
const showCards = async (p) => {
  for (const card of await p.locator(".example-card").all()) {
    await card.scrollIntoViewIfNeeded();
    await p.waitForTimeout(80);
  }
  await p.waitForFunction(() => [...document.querySelectorAll(".example-pic-drawing")].filter((d) => d.style.visibility !== "hidden" && d.querySelector(".mv-map")).length === document.querySelectorAll(".example-card").length);
  await p.evaluate(() => scrollTo(0, 0));
};
/** A whole page's screenshot, the window made as tall as the page first, so what draws as it comes on screen is drawn. */
const wholePage = async (p, name, width) => {
  await p.setViewportSize({ width, height: Math.min(12000, await p.evaluate(() => document.documentElement.scrollHeight)) });
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${output}/${name}.png` });
  await p.setViewportSize({ width, height: 900 });
};
/** Sideways: how far the page and anything on it runs past the window. */
const sideways = (p) =>
  p.evaluate(() => ({
    page: document.documentElement.scrollWidth - innerWidth,
    out: [...document.querySelectorAll(".prose *")]
      .filter((el) => !el.closest(".mv-diagram, .example-pic, pre, .chalk-frame") && getComputedStyle(el).position !== "absolute")
      .map((el) => [el.tagName + "." + el.className, Math.round(el.getBoundingClientRect().right - innerWidth)])
      .filter(([, past]) => past > 0)
      .slice(0, 3),
  }));
fresh["examples: the Reference's nav has Examples after Patterns, and its gallery draws a card per example"] = async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  p.on("pageerror", (error) => errors.push(error.message));
  await p.goto(`${base}/api`);
  const nav = await p.locator(".docs-side .ref-nav a").allTextContents();
  assert.equal(nav[nav.indexOf("Patterns") + 1], "Examples", `the Reference nav: ${nav.join(", ")}`);
  await p.locator(".docs-side .ref-nav a", { hasText: "Examples" }).click();
  await p.waitForURL(`${base}/examples`);
  await p.getByRole("heading", { level: 1, name: "Examples" }).waitFor();
  assert.equal(await p.locator(".docs-side .ref-nav a.here").textContent(), "Examples");
  assert.deepEqual(await p.locator(".example-card h2").allTextContents(), EXAMPLES.map((each) => each.name));
  await showCards(p);
  const cards = await p.evaluate(() =>
    [...document.querySelectorAll(".example-card")].map((card) => {
      const pic = card.querySelector(".example-pic");
      const r = pic.querySelector(".mv-map").getBoundingClientRect();
      const box = pic.getBoundingClientRect();
      const reachable = [...card.querySelectorAll("a[href], button, [tabindex]")].filter((el) => !el.closest("[inert]"));
      return {
        href: card.querySelector(".example-card-link").getAttribute("href"),
        states: pic.querySelectorAll(".mv-state").length,
        inside: r.width > 40 && r.left >= box.left - 1 && r.right <= box.right + 1 && r.top >= box.top - 1 && r.bottom <= box.bottom + 1,
        hidden: pic.getAttribute("aria-hidden") === "true" && pic.inert,
        links: reachable.length,
        count: card.querySelector(".example-count")?.textContent ?? "",
      };
    }),
  );
  for (const [index, card] of cards.entries()) {
    const example = EXAMPLES[index];
    assert.equal(card.href, `/examples/${example.id}`);
    assert.ok(card.states >= 4 && card.inside, `${example.id}'s card didn't draw its machine inside its picture (${JSON.stringify(card)})`);
    assert.ok(card.hidden, `${example.id}'s picture should be hidden from screen readers and inert`);
    assert.equal(card.links, 1, `${example.id}'s card should be one link`);
    assert.equal(card.count, example.machines.length > 1 ? `${example.machines.length} machines` : "");
  }
  // Tea spans the grid with its picture beside its words; the others sit two by two.
  const tops = await p.locator(".example-card").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  assert.ok(tops[1] > tops[0] && tops[1] === tops[2] && tops[3] === tops[4] && tops[3] > tops[1], `the cards' rows: ${tops}`);
  assert.equal(await p.locator(".example-more a").getAttribute("href"), `${GITHUB}/tree/${BRANCH}/examples`);
  // Over the picture, nothing of the diagram answers: no hover card, and a click opens the example.
  const pic = p.locator(".example-card").nth(1).locator(".example-pic");
  const box = await pic.boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
  await p.waitForTimeout(700);
  assert.equal(await p.locator(".example-pic .mv-state.open, .example-pic .mv-float").count(), 0, "a card's picture answered the pointer");
  await p.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await p.waitForURL(`${base}/examples/subscription`);
  await p.getByRole("heading", { level: 1, name: "SaaS subscription" }).waitFor();
  // Keyboard: one stop per card, the link.
  await p.goBack();
  await p.getByRole("heading", { level: 1, name: "Examples" }).waitFor();
  await p.locator(".example-card-link").first().focus();
  await p.keyboard.press("Tab");
  assert.equal(await p.evaluate(() => document.activeElement?.textContent), EXAMPLES[1].name, "Tab from one card should go to the next");
  await p.keyboard.press("Enter");
  await p.waitForURL(`${base}/examples/${EXAMPLES[1].id}`);
  await p.goto(`${base}/examples`);
  await showCards(p);
  await wholePage(p, "examples-gallery-1440", 1440);
  await p.close();
};
fresh["examples: each example's page draws its machines, its rules and its links to GitHub"] = async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  p.on("pageerror", (error) => errors.push(error.message));
  for (const example of EXAMPLES) {
    await p.goto(`${base}/examples/${example.id}`);
    await p.getByRole("heading", { level: 1, name: example.name }).waitFor();
    assert.equal(await p.title(), `${example.name} · Examples · State machines for Convex`);
    assert.equal(await p.locator(".example-crumb a").getAttribute("href"), "/examples");
    await p.waitForFunction((count) => document.querySelectorAll(".example-page .doc-figure .mv-map").length === count, example.machines.length);
    const page = await p.evaluate(() => ({
      order: [...document.querySelectorAll(".example-page > :is(h1, h2), .example-page > .example-machine")].map((el) => (el.matches(".example-machine") ? "diagram" : el.textContent)),
      named: [...document.querySelectorAll(".example-machine-name code:first-child")].map((el) => el.textContent),
      rules: [...document.querySelectorAll(".example-page pre")].map((pre) => pre.textContent),
      files: [...document.querySelectorAll(".example-page h2 ~ ul a")].map((a) => a.href),
      code: [...document.querySelectorAll(".example-page a")].find((a) => a.textContent === "See the code on GitHub")?.href,
    }));
    assert.deepEqual(page.order.filter((each, index, all) => each !== all[index - 1]), [example.name, "diagram", "What it shows", "The rules", "Files"], `${example.id}'s sections`);
    assert.deepEqual(page.named, example.machines.length > 1 ? example.machines : [], `${example.id}'s machines' headings`);
    assert.equal(page.rules.length, example.machines.length, `${example.id}'s rules blocks`);
    for (const [index, name] of example.machines.entries()) assert.match(page.rules[index], new RegExp(`export const \\w+ = defineMachine\\(schema, \\{\\s*name: "${name}"`), `${example.id}'s rules for ${name}`);
    assert.equal(page.code, `${GITHUB}/tree/${BRANCH}/${example.folder}`);
    assert.ok(page.files.length >= 4 && page.files.every((href) => href.startsWith(`${GITHUB}/blob/${BRANCH}/${example.folder}/`)), `${example.id}'s files: ${page.files.join(" ")}`);
    if (["subscription", "lobby", "tea"].includes(example.id)) await wholePage(p, `examples-${example.id}-1440`, 1440);
    // Its diagram opens a state as the guide's do.
    await p.locator(".example-page .doc-figure").first().scrollIntoViewIfNeeded();
    await p.locator(".example-page .doc-figure .mv-state").first().click();
    await p.waitForSelector(".example-page .doc-figure .mv-state.picked");
  }
  // The Reference's link to the tea example goes to its page.
  await p.goto(`${base}/setup`);
  await p.locator(".prose a[href='/examples/tea']").first().click();
  await p.getByRole("heading", { level: 1, name: "Tea order" }).waitFor();
  await p.close();
};
fresh["examples: nothing runs off the side at 390 and 320px, and the rules scroll inside their block"] = async () => {
  const p = await browser.newPage({ viewport: { width: 390, height: 900 }, reducedMotion: "reduce" });
  p.on("pageerror", (error) => errors.push(error.message));
  for (const width of [390, 320]) {
    await p.setViewportSize({ width, height: 900 });
    for (const target of ["/examples", "/examples/subscription", "/examples/lobby", "/examples/tea"]) {
      await p.goto(`${base}${target}`);
      await p.getByRole("heading", { level: 1 }).waitFor();
      if (target === "/examples") {
        await showCards(p);
        const lefts = await p.locator(".example-card").evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().left))).size);
        assert.equal(lefts, 1, `the cards should be one column at ${width}px`);
      } else {
        await p.waitForSelector(".example-page .doc-figure .mv-map");
        const rules = await p.locator(".example-page pre").first().evaluate((pre) => ({ scrolls: pre.scrollWidth > pre.clientWidth, right: pre.getBoundingClientRect().right }));
        assert.ok(rules.scrolls && rules.right <= width, `the rules should scroll inside their block at ${width}px on ${target} (${JSON.stringify(rules)})`);
        assert.equal(await p.locator(".example-page .doc-figure .mv-drawing.vertical").count(), await p.locator(".example-page .doc-figure").count(), `the diagrams should be vertical at ${width}px on ${target}`);
      }
      const over = await sideways(p);
      assert.ok(over.page <= 0 && over.out.length === 0, `${target} runs off the side at ${width}px: ${JSON.stringify(over)}`);
      if (width === 390) await wholePage(p, `examples-${target === "/examples" ? "gallery" : target.split("/")[2]}-390`, 390);
    }
  }
  await p.close();
};
fresh["examples: WebKit draws the gallery's pictures and an example's diagrams"] = async () => {
  const engine = await webkit.launch();
  try {
    const p = await engine.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    p.on("pageerror", (error) => errors.push(error.message));
    await p.goto(`${base}/examples`);
    await p.getByRole("heading", { level: 1, name: "Examples" }).waitFor();
    await showCards(p);
    await p.locator(".example-card-link", { hasText: "E-commerce order" }).click();
    await p.getByRole("heading", { level: 1, name: "E-commerce order" }).waitFor();
    await p.waitForFunction(() => document.querySelectorAll(".example-page .doc-figure .mv-map").length === 2);
    assert.equal(await p.locator(".example-page pre").count(), 2);
    await p.close();
  } finally {
    await engine.close();
  }
};

// Code boxes whose source opens with a file-name comment show it as a header row: the name, its note in chalk hand,
// and the copy button, over the code.
/** Each code box on the page: its header's name and note, its code's first line, and where its parts sit. */
const codeBoxes = (p) =>
  p.evaluate(() =>
    [...document.querySelectorAll(".prose .code-block")].map((box) => {
      const rect = (el) => el && (({ top, right, bottom, left }) => ({ top, right, bottom, left }))(el.getBoundingClientRect());
      const pre = box.querySelector("pre");
      return {
        head: box.querySelectorAll(".code-head").length,
        name: box.querySelector(".code-file")?.textContent ?? null,
        note: box.querySelector(".code-note")?.textContent ?? null,
        first: box.querySelector("code .line")?.textContent ?? "",
        code: pre.innerText,
        whole: box.innerText,
        headFirst: !!box.querySelector(".code-head + pre"),
        padTop: parseFloat(getComputedStyle(pre).paddingTop),
        box: rect(box),
        headRect: rect(box.querySelector(".code-head")),
        words: [...box.querySelectorAll(".code-file, .code-note")].map(rect),
        copy: rect(box.querySelector(".code-copy")),
        line: rect(box.querySelector("code .line")),
      };
    }),
  );
const overlaps = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
fresh["code: a file-name comment is the box's header, with its note, and copy leaves it out"] = async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  p.on("pageerror", (error) => errors.push(error.message));
  await p.goto(`${base}/guide/wiring`);
  await p.locator(".code-head").first().waitFor();
  const [machines, functions] = await codeBoxes(p);
  assert.deepEqual([machines.name, machines.note, functions.name, functions.note], ["convex/machines.ts", null, "convex/functions.ts", "import these instead of ./_generated/server"]);
  for (const box of [machines, functions]) {
    assert.ok(!box.code.includes(box.name) && /^export const/.test(box.first), `the file name is still in the code: ${JSON.stringify(box.first)}`);
    // Read once, before the code: the header comes first and the name isn't in the code.
    assert.ok(box.headFirst && box.whole.split(box.name).length === 2, `${box.name} should be read once, before its code`);
  }
  // Copy takes the code alone.
  await p.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => void (window.__copied = text) } }));
  await p.locator(".code-copy").first().click();
  await p.locator(".code-copy.ok").first().waitFor();
  const copied = await p.evaluate(() => window.__copied);
  assert.ok(copied.startsWith("export const machines") && !copied.includes("convex/machines.ts"), `copy took the file name: ${JSON.stringify(copied.slice(0, 60))}`);
  // A note in brackets shows without them; a box with no file name has no header and its code as written.
  await p.goto(`${base}/`);
  await p.locator(".code-head").first().waitFor();
  const page1 = await codeBoxes(p);
  assert.deepEqual([page1[0].name, page1[0].note], ["convex/schema.ts", "after a few edits with an agent"]);
  const bash = page1.find((box) => box.first.startsWith("npm install"));
  assert.ok(bash && bash.head === 0 && bash.name === null, "the install command's box shouldn't have a header");
  await p.goto(`${base}/setup`);
  await p.getByRole("heading", { level: 1 }).waitFor();
  const setup = await codeBoxes(p);
  const admin = setup.find((box) => box.first.startsWith("// The admin page."));
  assert.ok(admin && admin.head === 0, "the admin page's comment isn't a file name, so its box has no header");
  // A file named in the middle of a block stays in its code.
  const wiring = setup.find((box) => box.name === "convex/machines.ts");
  assert.ok(wiring?.code.includes("// convex/functions.ts: what app code imports instead of ./_generated/server"), "a file comment in the middle of a block should stay in the code");
  await p.goto(`${base}/guide/rules`);
  await p.locator(".chalk-notes .code-head").waitFor();
  assert.equal(await p.locator(".chalk-notes .code-file").textContent(), "convex/order.ts");
  await p.close();
};
fresh["code: the header's copy button clears the code and the name, nothing runs off the side at 390 and 320px"] = async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  p.on("pageerror", (error) => errors.push(error.message));
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 900 });
    for (const target of ["/guide/wiring", "/", "/setup", "/examples/subscription"]) {
      await p.goto(`${base}${target}`);
      await p.locator(".code-head").first().waitFor();
      await p.evaluate(() => document.fonts.ready);
      for (const box of await codeBoxes(p)) {
        if (!box.head) {
          // As it always was: on a phone the code starts below the copy button.
          if (width < 720) assert.ok(box.copy.bottom <= box.line.top, `${target} at ${width}px: the copy button covers a box's code`);
          continue;
        }
        const where = `${box.name} on ${target} at ${width}px`;
        assert.ok(box.copy.bottom <= box.headRect.bottom && box.copy.top >= box.headRect.top - 1, `${where}: the copy button isn't in the header row (${JSON.stringify([box.copy, box.headRect])})`);
        assert.ok(box.copy.bottom <= box.line.top, `${where}: the copy button covers the code`);
        assert.ok(box.words.every((words) => !overlaps(words, box.copy)), `${where}: the copy button covers the name or its note`);
        assert.ok(box.words.every((words) => words.right <= box.box.right && words.right <= width), `${where}: the header runs off the side`);
        if (width < 720) assert.ok(box.padTop < 20, `${where}: the code keeps the room a phone gives a copy button (${box.padTop}px)`);
      }
      if (width < 720) {
        // The boxes and their headers; the rest of the page's prose has its own checks.
        const over = await p.evaluate(() => ({
          page: document.documentElement.scrollWidth - innerWidth,
          out: [...document.querySelectorAll(".prose .code-block, .prose .code-head *")].filter((el) => el.getBoundingClientRect().right > innerWidth).length,
        }));
        assert.ok(over.page <= 0 && over.out === 0, `${target}'s code boxes run off the side at ${width}px: ${JSON.stringify(over)}`);
      }
    }
  }
  await p.close();
};

// A chalk-marked phrase stays in its column: on one line it has the drawn underline, and one too long for a small
// phone wraps under a plain underline.
fresh["marks: an underlined phrase fits its column, wrapping on a small phone"] = async () => {
  const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  p.on("pageerror", (error) => errors.push(error.message));
  const wrapped = {};
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 900 });
    for (const target of ["/", "/guide/states", "/guide/rules", "/guide/wiring", "/guide/calling", "/guide/viewer"]) {
      await p.goto(`${base}${target}`);
      await p.locator(".chalk-mark").first().waitFor();
      await p.evaluate(() => document.fonts.ready);
      await p.waitForTimeout(150);
      const marks = await p.evaluate(() =>
        [...document.querySelectorAll(".prose .chalk-mark")].map((el) => {
          const { left, right } = el.getBoundingClientRect();
          return {
            text: el.textContent,
            left: Math.round(left),
            right: Math.round(right),
            lines: new Set([...el.getClientRects()].map((rect) => Math.round(rect.top))).size,
            drawn: !!el.querySelector("svg"),
            underline: getComputedStyle(el).textDecorationLine,
          };
        }),
      );
      assert.ok(marks.length > 0, `${target} has no marked phrase`);
      for (const mark of marks) {
        const where = `"${mark.text}" on ${target} at ${width}px`;
        assert.ok(mark.left >= 0 && mark.right <= width, `${where} runs off the side (${mark.left} to ${mark.right})`);
        if (mark.lines === 1) assert.ok(mark.drawn && mark.underline === "none", `${where} is on one line without its drawn underline`);
        else assert.ok(!mark.drawn && mark.underline === "underline", `${where} wraps without a plain underline`);
      }
      wrapped[`${target} ${width}`] = marks.filter((mark) => mark.lines > 1).length;
    }
  }
  assert.equal(wrapped["/guide/wiring 320"], 1, "page 4's long phrase doesn't wrap at 320px");
  assert.equal(wrapped["/guide/wiring 390"], 0, "page 4's long phrase wraps at 390px, where it fits on a line");
  assert.equal(wrapped["/guide/wiring 1440"], 0, "page 4's long phrase wraps on a desktop");
  await p.close();
};

// The loading intro: there over the page on a load's first frame, gone by 2.5 seconds, out of the way of any
// press, on every load and never on moving between pages, never with reduced motion.
const playedThrough = async (p, what) => {
  await p.waitForFunction(() => window.__intro.gone !== null, null, { timeout: 4000 });
  const seen = await introNow(p);
  assert.ok(seen.at && !seen.pageFirst, `${what}: the page showed before the intro's cover (${JSON.stringify(seen)})`);
  assert.deepEqual(
    { ...seen.first, heading: !!seen.first.heading },
    { heading: true, cover: "1", hidden: "true", position: "fixed", pointer: "none", focusable: 0 },
    `${what}: the intro's first frame`,
  );
  assert.ok(seen.gone - seen.at < 2500, `${what}: the intro took ${Math.round(seen.gone - seen.at)}ms to go`);
  return seen;
};
fresh["intro: plays over the page on every load, goes, and doesn't play on moving between pages"] = async () => {
  const p = await introPage();
  await p.goto(base);
  const seen = await playedThrough(p, "first load");
  assert.ok(seen.gone - seen.at > 1500, `the intro ended early, at ${Math.round(seen.gone - seen.at)}ms`);
  assert.equal(await p.locator("canvas").count(), 0, "the intro's canvas stayed");
  await p.locator(".docs-side a", { hasText: "The states" }).click();
  await p.getByRole("heading", { level: 1, name: /The states/ }).waitFor();
  await p.waitForTimeout(600);
  assert.equal((await introNow(p)).again, false, "the intro played again on moving to page 2");
  for (const how of ["reload", "another page"]) {
    if (how === "reload") await p.reload();
    else await p.goto(`${base}/guide/rules`);
    await playedThrough(p, how === "reload" ? "a reload" : "another page opened by its address");
  }
  await p.close();
};
fresh["intro: the screen stays dark through it, with a cloud of dust and no flash of white"] = async () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    const p = await introPage({ viewport });
    await p.goto(base);
    const seen = await playedThrough(p, `at ${viewport.width}px`);
    assert.ok(seen.looks >= 6, `the intro was looked at only ${seen.looks} times at ${viewport.width}px`);
    assert.ok(seen.white > 0.03, `the intro let out no dust at ${viewport.width}px (${seen.white.toFixed(2)} of the screen)`);
    assert.ok(seen.white < 0.3, `the intro whitened ${Math.round(seen.white * 100)}% of the screen at ${viewport.width}px`);
    await p.close();
  }
};
fresh["intro: a click, a key or the wheel during it ends it at once and still does what it does"] = async () => {
  const p = await introPage();
  await p.goto(base, { waitUntil: "commit" });
  await p.locator(".intro").waitFor({ state: "attached" });
  await p.waitForTimeout(250);
  await p.locator(".docs-side a", { hasText: "The rules" }).click();
  assert.equal(await p.locator(".intro").count(), 0, "a click didn't end the intro");
  await p.getByRole("heading", { level: 1, name: /The rules/ }).waitFor();
  assert.equal(new URL(p.url()).pathname, "/guide/rules", "the click during the intro didn't follow its link");
  const clicked = await introNow(p);
  assert.ok(clicked.gone - clicked.at < 1200, "the click ended the intro late");
  await p.close();
  const keyed = await introPage();
  await keyed.goto(base, { waitUntil: "commit" });
  await keyed.locator(".intro").waitFor({ state: "attached" });
  await keyed.waitForTimeout(250);
  await keyed.keyboard.press("Tab");
  assert.equal(await keyed.locator(".intro").count(), 0, "a key didn't end the intro");
  assert.ok(await keyed.evaluate(() => !!document.activeElement?.closest(".site")), "Tab during the intro didn't move focus into the page");
  await keyed.close();
  const rolled = await introPage();
  await rolled.goto(base, { waitUntil: "commit" });
  await rolled.locator(".intro").waitFor({ state: "attached" });
  await rolled.getByRole("heading", { level: 1 }).waitFor();
  await rolled.mouse.move(700, 500);
  await rolled.mouse.wheel(0, 400);
  await rolled.waitForTimeout(300);
  assert.equal(await rolled.locator(".intro").count(), 0, "the wheel didn't end the intro");
  assert.ok((await rolled.evaluate(() => scrollY)) > 100, "the wheel during the intro didn't scroll the page");
  await rolled.close();
};
fresh["intro: none with reduced motion, and it goes if the canvas can't draw"] = async () => {
  const p = await introPage({ reducedMotion: "reduce" });
  for (const target of ["/", "/guide/rules"]) {
    await p.goto(`${base}${target}`);
    await p.getByRole("heading", { level: 1 }).waitFor();
    await p.waitForTimeout(400);
    const seen = await introNow(p);
    assert.ok(!seen.at && !seen.there, `the intro played with reduced motion on ${target}`);
  }
  await p.close();
  const blind = await introPage();
  await blind.addInitScript(() => (HTMLCanvasElement.prototype.getContext = () => null));
  await blind.goto(base);
  await blind.getByRole("heading", { level: 1 }).waitFor();
  await blind.waitForTimeout(300);
  // It may go before it's ever seen.
  const seen = await introNow(blind);
  assert.ok(!seen.there && (!seen.at || seen.gone - seen.at < 300), `without a canvas the intro stayed (${JSON.stringify(seen)})`);
  await blind.close();
};
fresh["intro: nothing off the side at 390px while it plays"] = async () => {
  const p = await introPage({ viewport: { width: 390, height: 844 } });
  await p.goto(base, { waitUntil: "commit" });
  await p.locator(".intro").waitFor({ state: "attached" });
  for (let i = 0; i < 12; i++) {
    const over = await p.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth, scrollX }));
    assert.ok(over.page <= 0 && over.scrollX === 0, `the page runs off the side during the intro at 390px: ${JSON.stringify(over)}`);
    await p.waitForTimeout(120);
  }
  await playedThrough(p, "390px");
  await p.close();
};
fresh["intro: WebKit plays it over the page and it goes"] = async () => {
  const engine = await webkit.launch();
  try {
    const p = await introPage({}, engine);
    await p.goto(base);
    await playedThrough(p, "WebKit");
    await p.close();
  } finally {
    await engine.close();
  }
};
fresh["intro: its moments, held still, and how smoothly it runs at 1440 by 900"] = async () => {
  const moments = { "1440": [["1-tap", 250], ["2-bounce", 360], ["3-clap", 490], ["4-cloud", 610], ["5-page", 860]], "390": [["3-clap", 490], ["4-cloud", 610]] };
  for (const [width, shots] of Object.entries(moments)) {
    for (const [name, t] of shots) {
      const p = await introPage({ viewport: width === "390" ? { width: 390, height: 844 } : { width: 1440, height: 900 } });
      await p.clock.install({ time: 0 });
      await p.clock.pauseAt(1000);
      await p.goto(base);
      await p.getByRole("heading", { level: 1 }).waitFor();
      await p.evaluate(() => document.fonts.ready);
      // The intro's clock starts on its first frame, one frame in.
      await p.clock.runFor(t + 16);
      await p.screenshot({ path: `${output}/intro-${width}-${name}.png` });
      await p.close();
    }
  }
  // How smoothly the page's first 2.2 seconds run with the intro and without it (the page alone is busy as it
  // loads): the gaps between frames, and the main thread's busy time, from Chrome's own counters.
  const measure = async (p) => {
    await p.addInitScript(() => {
      const at = (window.__frameAt = []);
      const tick = (now) => (at.push(now), now < 2200 && requestAnimationFrame(tick));
      requestAnimationFrame(tick);
    });
    const cdp = await p.context().newCDPSession(p);
    await cdp.send("Performance.enable");
    await p.goto(base);
    await p.waitForTimeout(2400);
    const busy = (await cdp.send("Performance.getMetrics")).metrics.find((metric) => metric.name === "TaskDuration").value * 1000;
    const at = await p.evaluate(() => window.__frameAt);
    await p.close();
    const gaps = at.slice(1).map((t, i) => t - at[i]).sort((a, b) => a - b);
    const pick = (share) => gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * share))].toFixed(1);
    return `${at.length} frames, gaps median ${pick(0.5)}ms, 95th ${pick(0.95)}ms, main thread busy ${Math.round(busy)}ms`;
  };
  const playing = await measure(await introPage());
  const still = await measure(await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: "no-preference" }));
  console.log(`      first 2.2s at 1440x900 with the intro: ${playing}\n      and without it: ${still}`);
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

  // Step through every guide page via the Next pager button.
  for (let i = 0; i < GUIDE_PAGES.length; i++) {
    const expected = GUIDE_PAGES[i];
    await page.getByRole("heading", { level: 1, name: new RegExp(expected.heading) }).waitFor();
    assert.equal(new URL(page.url()).pathname, expected.path);

    // Every numbered sidebar item must be visible on desktop.
    const visibleNumbers = await page.locator(".docs-side .docs-steps .nav-n").evaluateAll((els) =>
      els.filter((el) => getComputedStyle(el).display !== "none" && el.getBoundingClientRect().width > 0).map((el) => el.textContent?.trim()),
    );
    assert.deepEqual(visibleNumbers, STEPS);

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

    await page.waitForTimeout(200);
    await shot(`page-${expected.n}-desktop`);

    if (i < GUIDE_PAGES.length - 1) {
      await page.locator(".page-pager .pager-next").click();
    }
  }

  // Previous link and browser Back work.
  await page.locator(".page-pager .pager-prev").click();
  assert.equal(new URL(page.url()).pathname, "/guide/calling");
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
    ["/guide/diagrams", "/guide/viewer"],
  ]) {
    await page.goto(`${base}${from}`);
    await page.waitForURL((url) => url.pathname === to, { timeout: 5_000 });
  }

  // Reference page uses the same unified docs layout.
  await page.goto(`${base}/api`);
  await page.getByRole("heading", { level: 1, name: "API" }).waitFor();
  assert.equal(await page.locator(".docs-side .docs-steps li").count(), GUIDE_PAGES.length);
  await shot("reference-api-desktop");

  // Check responsive widths (no horizontal overflow, visible numbers).
  for (const width of [320, 390, 1280, 1440, 2400]) {
    await page.setViewportSize({ width, height: 900 });
    for (const target of ["/", "/guide/states", "/guide/rules", "/guide/viewer"]) {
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
        assert.equal(count, GUIDE_PAGES.length, `step numbers missing at ${width}px on ${target}`);
      } else {
        assert.equal(await page.locator(".docs-mobile-nav").isVisible(), true);
        if (width <= 390 && target === "/") {
          // Page 1's orders figure fits the phone: nothing of it past the window's edge.
          const fig = await page.locator(ORDERS).evaluate((el) => {
            const r = el.getBoundingClientRect();
            const out = [...el.querySelectorAll(".orders-row, .orders-play, .doc-figure-link, .mv-map")].filter((each) => each.getBoundingClientRect().right > innerWidth + 0.5).length;
            return { left: r.left, right: r.right, out };
          });
          assert.ok(fig.left >= 0 && fig.right <= width && fig.out === 0, `page 1's orders figure runs off a ${width}px screen (${JSON.stringify(fig)})`);
        }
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

  // Copy only claims success when it worked.
  {
    const p = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
    p.on("pageerror", (error) => errors.push(error.message));
    await p.goto(`${base}/guide/calling`);
    await p.locator(".code-copy").first().waitFor();
    await p.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { value: { writeText: () => Promise.reject(new DOMException("denied", "NotAllowedError")) } });
      document.execCommand = () => false;
    });
    await p.locator(".code-copy").first().click();
    await p.locator(".code-copy.failed").first().waitFor();
    assert.equal(await p.locator(".code-copy").first().textContent(), "couldn't copy");
    await p.close();
  }

  // Hovering a state expands a figure horizontally into the open right chalkboard margin (page 1's orders figure,
  // which starts at the column's width), fading out the margin note, keeping Cold unclipped, and collapsing back at
  // rest. Page 1's overview starts wide already: opening Cold there never narrows it, never runs it off the board,
  // and never clips Cold.
  for (const [target, figure] of [["/", ORDERS], ["/", ".doc-figure"]]) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto(`${base}${target}`);
    await page.locator(figure).first().scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    const restW = Math.round((await page.locator(figure).first().boundingBox()).width);
    const tBox = await page.locator(figure).first().locator(".mv-state[data-kind='cold']").boundingBox();
    await page.mouse.move(tBox.x + tBox.width / 2, tBox.y + tBox.height / 2, { steps: 4 });
    await page.waitForFunction((figure) => document.querySelector(`${figure} .mv-state.open`), figure);
    await page.waitForTimeout(300);
    const openMeasure = await page.evaluate((figure) => {
      const fig = document.querySelector(figure).getBoundingClientRect();
      const board = document.querySelector(".board-surface").getBoundingClientRect();
      const open = document.querySelector(`${figure} .mv-state.open`).getBoundingClientRect();
      const pointer = document.querySelector(`${figure} .chalk-pointer`);
      return {
        figW: Math.round(fig.width),
        figRight: Math.round(fig.right),
        boardRight: Math.round(board.right),
        openRight: Math.round(open.right),
        pointerOpacity: pointer ? getComputedStyle(pointer).opacity : null,
      };
    }, figure);
    if (figure !== ORDERS) assert.ok(openMeasure.figW >= restW, `page 1's figure narrowed as Cold opened (rest ${restW}, open ${openMeasure.figW})`);
    else assert.ok(openMeasure.figW > restW + 80, `expected figure to widen on hover (rest ${restW}, open ${openMeasure.figW})`);
    assert.ok(openMeasure.figRight <= openMeasure.boardRight - 10, `expanded figure overflowed board (${openMeasure.figRight} > ${openMeasure.boardRight})`);
    assert.ok(openMeasure.openRight <= openMeasure.figRight - 4, `opened Cold clipped on right (${openMeasure.openRight} > ${openMeasure.figRight})`);
    if (openMeasure.figW > restW) assert.equal(openMeasure.pointerOpacity ?? "0", "0", "margin note should fade out while figure expands right");
    await shot(figure === ORDERS ? "page-1-orders-expanded-x-desktop" : "page-1-expanded-x-desktop");
    // Moving away collapses the figure back to its rest width cleanly.
    await page.mouse.move(20, 20, { steps: 4 });
    await page.waitForFunction((figure) => !document.querySelector(`${figure} .mv-state.open`), figure);
    await page.waitForTimeout(300);
    const backW = Math.round((await page.locator(figure).first().boundingBox()).width);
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
    await p.locator(".doc-figure .mv-state[data-kind='steeping']").first().click();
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
    await page.goto(base);
    await page.waitForSelector(".doc-figure-body");
    const grips = await page.locator(".doc-figure:has(.mv-diagram) .fig-grip[aria-label='Resize diagram']").count();
    const diagrams = await page.locator(".doc-figure:has(.mv-diagram)").count();
    assert.ok(diagrams === 2 && grips === diagrams, `expected a resize grip on each of page 1's two diagram figures (${grips}/${diagrams})`);

    const measure = (p, figure = ".doc-figure") => p.locator(figure).first().evaluate((fig) => {
      const r = fig.getBoundingClientRect();
      const d = fig.querySelector(".mv-drawing").getBoundingClientRect();
      const b = fig.closest(".board-surface").getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), right: Math.round(r.right), drawW: Math.round(d.width), drawH: Math.round(d.height), boardRight: Math.round(b.right), page: document.documentElement.scrollWidth, inner: innerWidth };
    });
    const dragGrip = async (p, dx, dy, figure = ".doc-figure") => {
      await p.locator(`${figure} .fig-grip`).first().scrollIntoViewIfNeeded();
      const g = await p.locator(`${figure} .fig-grip`).first().boundingBox();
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

    // The rest on page 1's orders figure, which starts at the column's width.
    const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    p.on("pageerror", (error) => errors.push(error.message));
    await p.goto(base);
    await p.locator(ORDERS).scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    const rest = await measure(p, ORDERS);
    await dragGrip(p, 160, 120, ORDERS);
    const some = await measure(p, ORDERS);
    assert.ok(some.w > rest.w + 100 && some.h > rest.h + 80, `dragging the grip didn't grow the figure (${JSON.stringify(rest)} -> ${JSON.stringify(some)})`);
    assert.ok(some.drawW > rest.drawW + 60 && some.drawH > rest.drawH + 15, `the drawing didn't grow with its figure (${JSON.stringify(rest)} -> ${JSON.stringify(some)})`);
    await p.screenshot({ path: `${output}/page-1-orders-resized.png` });
    await dragGrip(p, 2000, 2000, ORDERS);
    const most = await measure(p, ORDERS);
    assert.ok(most.right <= most.boardRight - 10, `a resized figure ran off the board (${most.right} > ${most.boardRight})`);
    assert.ok(most.h <= Math.round(1000 * 0.85) + 2, `a resized figure grew past the tallest (${most.h})`);
    assert.ok(most.page <= most.inner, `resizing made the page scroll sideways (${most.page} > ${most.inner})`);
    // Never smaller than at rest.
    {
      // Up and left past its top left corner (kept inside the window, where the pointer's moves are seen).
      await p.evaluate((figure) => scrollBy(0, document.querySelector(figure).getBoundingClientRect().top - 60), ORDERS);
      const g = await p.locator(`${ORDERS} .fig-grip`).boundingBox();
      await dragGrip(p, 20 - g.x, 30 - g.y, ORDERS);
    }
    const least = await measure(p, ORDERS);
    assert.ok(Math.abs(least.w - rest.w) <= 1 && Math.abs(least.h - rest.h) <= 2, `a figure shrank below its rest size (${JSON.stringify(rest)} -> ${JSON.stringify(least)})`);
    // A resize whose release never reaches the page ends on the next move with no button held.
    {
      const g = await p.locator(`${ORDERS} .fig-grip`).boundingBox();
      const cdp = await p.context().newCDPSession(p);
      await p.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
      await p.mouse.down();
      await p.mouse.move(g.x + 80, g.y + 60, { steps: 4 });
      const held = await measure(p, ORDERS);
      for (const [dx, dy] of [[140, 120], [220, 200], [260, 240]])
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: Math.round(g.x + dx), y: Math.round(g.y + dy), button: "none", buttons: 0 });
      await p.waitForTimeout(150);
      const after = await measure(p, ORDERS);
      assert.deepEqual([after.w, after.h], [held.w, held.h], "a resize kept following a pointer with no button held");
      assert.equal(await p.locator(".doc-figure.resizing").count(), 0, "the figure still looks mid-resize");
      await cdp.detach();
      await p.mouse.up();
    }
    // Double-click puts it back.
    await p.locator(`${ORDERS} .fig-grip`).dblclick();
    await p.waitForTimeout(250);
    const back = await measure(p, ORDERS);
    assert.ok(Math.abs(back.w - rest.w) <= 1 && Math.abs(back.h - rest.h) <= 2, `double-click didn't put the figure back (${JSON.stringify(rest)} -> ${JSON.stringify(back)})`);
    // Arrow keys step it.
    await p.locator(`${ORDERS} .fig-grip`).focus();
    await p.keyboard.press("ArrowRight");
    await p.keyboard.press("ArrowDown");
    const keyed = await measure(p, ORDERS);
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

  // Page 1's made-up orders move on their own: a move every second or two changes the counts on the drawing and a
  // row's chip at once, lights the arrow it took and flashes the row. Pause stops it, play moves at once, and it
  // waits while it's off screen or the tab is hidden. Nothing on the page moves as it runs. One static label, no live region.
  {
    const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "no-preference" });
    p.on("pageerror", (error) => errors.push(error.message));
    await p.goto(base);
    const fig = p.locator(ORDERS);
    await fig.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    assert.match(await fig.getAttribute("aria-label"), /made-up tea orders/i, "the orders figure needs a static label");
    assert.equal(await fig.locator("[aria-live], [role='status'], [role='log']").count(), 0, "the orders figure shouldn't announce its moves");
    assert.match(await fig.locator(".chalk-pointer").textContent(), /Made-up orders, moving on their own/, "the orders figure should say its orders are made up");
    assert.match(await fig.locator("a.doc-figure-link[href='/playground']").textContent(), /Try it on a live deployment/, "the orders figure should link to the live playground");
    const changed = (was) => (now) => now.counts !== was.counts && now.rows !== was.rows;
    const waitFor = async (test, ms, what) => {
      const until = Date.now() + ms;
      for (;;) {
        const now = await ordersNow(p);
        if (test(now)) return now;
        assert.ok(Date.now() < until, `${what} (${JSON.stringify(now)})`);
        await p.waitForTimeout(100);
      }
    };
    // It runs, and nothing around it moves while it does.
    const geometry = () =>
      fig.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [r.top, r.height, r.width, el.querySelector(".orders-list").getBoundingClientRect().height, el.nextElementSibling.getBoundingClientRect().top, document.documentElement.scrollHeight].map(Math.round).join(",");
      });
    const rest = await geometry();
    let at = await ordersNow(p);
    let moves = 0;
    const started = Date.now();
    while (moves < 4) {
      at = await waitFor(changed(at), 4000, "page 1's orders didn't move within 4s");
      assert.ok(at.lit, "a move didn't light the arrow it took");
      assert.equal(at.flashed, 1, "a move didn't flash its row");
      assert.equal(await geometry(), rest, "the page moved as the orders figure ran");
      // The rows are packed, top down, with no hole where one left. A slide is still on its way on a slow browser,
      // so it gets a second and a half to settle: a hole that stays is the failure.
      const holes = () =>
        fig.evaluate((el) => {
          const rows = [...el.querySelectorAll(".orders-row")];
          const top = el.querySelector(".orders-list ul").getBoundingClientRect().top;
          return rows.map((row, i) => Math.round(row.getBoundingClientRect().top - top - i * row.offsetHeight)).filter((off) => Math.abs(off) > 1);
        });
      await p.waitForTimeout(350);
      let gaps = await holes();
      for (const until = Date.now() + 1500; gaps.length && Date.now() < until; gaps = await holes()) await p.waitForTimeout(80);
      assert.deepEqual(gaps, [], "page 1's orders list has a hole in it");
      if (moves === 1) await fig.screenshot({ path: `${output}/page-1-orders-moving.png` });
      moves++;
    }
    const each = (Date.now() - started) / moves;
    assert.ok(each > 700 && each < 2600, `page 1's orders should move every 1 to 2 seconds (every ${Math.round(each)}ms)`);
    // Pause stops it; play moves at once.
    await fig.getByRole("button", { name: "Pause the orders" }).click();
    await p.waitForTimeout(200);
    const paused = await ordersNow(p);
    await p.waitForTimeout(3500);
    assert.equal((await ordersNow(p)).rows, paused.rows, "page 1's orders moved while paused");
    await fig.getByRole("button", { name: "Play the orders" }).click();
    await waitFor(changed(paused), 400, "playing page 1's orders again didn't move them at once");
    // Off screen, it waits.
    await p.evaluate(() => scrollTo(0, 0));
    await p.waitForTimeout(400);
    const away = await ordersNow(p);
    await p.waitForTimeout(3500);
    assert.equal((await ordersNow(p)).rows, away.rows, "page 1's orders moved while off screen");
    await fig.scrollIntoViewIfNeeded();
    await waitFor(changed(away), 4000, "page 1's orders didn't start again back on screen");
    // In a hidden tab, it waits.
    const hide = (state) => p.evaluate((state) => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
    await hide("hidden");
    await p.waitForTimeout(200);
    const hidden = await ordersNow(p);
    await p.waitForTimeout(3500);
    assert.equal((await ordersNow(p)).rows, hidden.rows, "page 1's orders moved in a hidden tab");
    await hide("visible");
    await waitFor(changed(hidden), 4000, "page 1's orders didn't start again in a shown tab");
    await p.close();
  }

  // With reduced motion, page 1's orders don't move on their own: a settled crowd across several states, and the
  // button makes one move a click, shown at once on the drawing and in the list.
  {
    const p = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
    p.on("pageerror", (error) => errors.push(error.message));
    await p.goto(base);
    const fig = p.locator(ORDERS);
    await fig.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    const still = await ordersNow(p);
    assert.ok(Object.values(JSON.parse(still.counts)).filter((count) => count !== "0").length >= 3, `page 1's orders should start spread across several states (${still.counts})`);
    await p.waitForTimeout(3500);
    assert.equal((await ordersNow(p)).rows, still.rows, "page 1's orders moved on their own with reduced motion");
    const step = fig.getByRole("button", { name: "Next move" });
    let was = still;
    for (let i = 0; i < 3; i++) {
      await step.click();
      await p.waitForTimeout(150);
      const now = await ordersNow(p);
      assert.ok(now.counts !== was.counts && now.rows !== was.rows && now.lit && now.flashed === 1, `Next move didn't show a move at once (${JSON.stringify(now)})`);
      assert.equal(now.lit.split(",").length, 1, "Next move made more than one move");
      if (i === 0) await fig.screenshot({ path: `${output}/page-1-orders-step.png` });
      was = now;
    }
    await p.close();
  }

  // Page 2's video asks nothing of YouTube until it's played: a local poster and a real button, its title a link to
  // the video's page. Played, the player comes in at once from youtube-nocookie.com.
  for (const width of [1440, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    p.on("pageerror", (error) => errors.push(error.message));
    const asked = [];
    p.on("request", (request) => /(^|\.)(youtube\.com|youtube-nocookie\.com|ytimg\.com|googlevideo\.com|ggpht\.com|youtu\.be)$/.test(new URL(request.url()).hostname) && asked.push(request.url()));
    await p.goto(`${base}/guide/states`);
    const play = p.getByRole("button", { name: "Play video: The secret to migrations" });
    await play.scrollIntoViewIfNeeded();
    await p.waitForTimeout(600);
    const poster = await p.locator(".doc-video img").evaluate((img) => ({ src: img.currentSrc, w: img.naturalWidth, h: img.naturalHeight }));
    assert.ok(poster.w >= 640 && new URL(poster.src).origin === new URL(base).origin, `the video's poster should be the site's own image (${JSON.stringify(poster)})`);
    const link = p.locator(".doc-video figcaption a");
    assert.equal(await link.getAttribute("href"), "https://www.youtube.com/watch?v=nXIgTQuhydA");
    assert.equal(await link.getAttribute("target"), "_blank");
    assert.equal(await link.textContent(), "The secret to migrations");
    assert.ok((await p.evaluate(() => document.documentElement.scrollWidth)) <= width, `the video made page 2 scroll sideways at ${width}px`);
    assert.deepEqual(asked, [], `page 2 asked YouTube for something before the video was played at ${width}px`);
    await p.locator(".doc-video").screenshot({ path: `${output}/page-2-video-${width}.png` });
    if (width === 1440) {
      await play.click();
      const frame = p.locator(".doc-video iframe");
      await frame.waitFor({ timeout: 500 });
      assert.equal(await frame.getAttribute("src"), "https://www.youtube-nocookie.com/embed/nXIgTQuhydA?autoplay=1");
      assert.equal(await frame.getAttribute("title"), "The secret to migrations");
      assert.equal(await frame.getAttribute("allow"), "autoplay; encrypted-media; picture-in-picture");
      assert.notEqual(await frame.getAttribute("allowfullscreen"), null, "the player should be allowed full screen");
      assert.equal(await p.evaluate(() => document.activeElement?.tagName), "IFRAME", "focus should go to the player");
    }
    await p.close();
  }

  // Zooming a diagram (wheel, pinch, touch, WebKit) and page 1's figure starting bigger: the checks above `only`.
  for (const check of Object.values(fresh)) await check();

  // Saved localStorage preference was never clobbered by docs pages.
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("machines-viewer:settings:v1")).theme), "light");

  // Playground loads cleanly in the chalk theme.
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/playground`);
  await page.locator(".pg-strip").waitFor();
  assert.equal(await page.locator(".playground-note").count(), 0, "the playground has no paragraph of text over its buttons");
  await page.waitForTimeout(1500);
  await shot("playground-desktop");

  // The playground's buttons. This runs against the public deployment too, so what it does to the shop is
  // net zero: one order placed and that order removed. It never presses Start again, and Keep it moving
  // and the failures run on answers faked in the browser, which never reach the backend.
  const STRIP = ["New order", "Next move", "Skip a wait", "Clear finished", "Start again", "Keep it moving"];
  const strip = page.locator(".pg-strip");
  const stripButton = (name) => strip.getByRole("button", { name, exact: true });
  const said = strip.locator(".pg-said");
  const stripLayout = () =>
    page.evaluate(() => {
      const box = (el) => el.getBoundingClientRect();
      const plank = document.querySelector(".pg-strip");
      const answer = document.querySelector(".pg-said");
      const answerStyle = getComputedStyle(answer);
      return {
        overflow: document.documentElement.scrollWidth - innerWidth,
        headBottom: Math.round(box(document.querySelector(".site-head")).bottom),
        headShadow: getComputedStyle(document.querySelector(".site-head")).boxShadow,
        plankTop: Math.round(box(plank).top),
        plankWood: getComputedStyle(plank).backgroundImage,
        answer: { width: Math.round(box(answer).width), height: Math.round(box(answer).height), isDrawn: answerStyle.backgroundColor !== "rgba(0, 0, 0, 0)" },
        buttons: [...plank.querySelectorAll("button")].map((b) => {
          const r = box(b);
          return { name: b.textContent.trim(), top: Math.round(r.top), height: Math.round(r.height), out: r.left < 0 || r.right > innerWidth };
        }),
      };
    });
  // Wide, the buttons all show and the empty answer draws nothing; on a phone they're one row that swipes sideways
  // inside the plank, and the answer's slate is drawn while empty so the viewer doesn't move when it fills.
  for (const width of [1440, 390, 320]) {
    await page.setViewportSize({ width, height: width > 1000 ? 1000 : 844 });
    await page.goto(`${base}/playground#/`);
    // Going to the same page by its hash keeps the last width's answer, focus and scroll: start fresh.
    await page.reload();
    await strip.waitFor();
    await page.locator(".mv-type-head").first().waitFor();
    await page.evaluate(() => document.fonts.ready);
    const layout = await stripLayout();
    assert.deepEqual(layout.buttons.map((b) => b.name), STRIP, `the playground's buttons at ${width}px`);
    assert.ok(layout.buttons.every((b) => b.height >= 44), `a playground button is under 44px tall at ${width}px: ${JSON.stringify(layout.buttons)}`);
    assert.ok(layout.overflow <= 0, `the playground scrolls sideways by ${layout.overflow}px at ${width}px`);
    assert.match(layout.plankWood, /oak-h/, `the playground's buttons should sit on an oak plank at ${width}px`);
    assert.ok(Math.abs(layout.plankTop - layout.headBottom) <= 1, `the plank should start where the top bar ends at ${width}px (bar ends at ${layout.headBottom}, plank at ${layout.plankTop})`);
    assert.equal(layout.headShadow, "none", `the top bar's wooden rail should give way to the plank at ${width}px`);
    assert.equal(await said.textContent(), "");
    assert.equal(await said.getAttribute("aria-live"), "polite");
    if (width > 1000) {
      assert.ok(layout.buttons.every((b) => !b.out), `a playground button is off screen at ${width}px: ${JSON.stringify(layout.buttons)}`);
      assert.ok(layout.answer.width <= 1 && !layout.answer.isDrawn, `the empty answer should draw nothing at ${width}px: ${JSON.stringify(layout.answer)}`);
    } else {
      assert.equal(new Set(layout.buttons.map((b) => b.top)).size, 1, `the playground's buttons should be one row at ${width}px: ${JSON.stringify(layout.buttons)}`);
      assert.ok(layout.buttons.at(-1).out, `the last playground button should start out of view, cut off by the screen's edge, at ${width}px`);
      assert.ok(layout.answer.isDrawn && layout.answer.height >= 44, `the answer's slate should be drawn while empty at ${width}px: ${JSON.stringify(layout.answer)}`);
      await stripButton("Keep it moving").focus();
      // The row may scroll there smoothly.
      const isLastInView = await page
        .waitForFunction(() => {
          const r = document.activeElement.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth;
        }, null, { timeout: 3000 })
        .then(() => true, () => false);
      const lastShown = await stripLayout();
      assert.ok(isLastInView, `focusing the last playground button should bring it into view at ${width}px: ${JSON.stringify(lastShown.buttons.at(-1))}`);
      assert.ok(lastShown.overflow <= 0, `bringing the last button into view scrolled the page sideways at ${width}px`);
    }
    await page.waitForTimeout(500);
    await shot(`playground-strip-${width}`);
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto(`${base}/playground#/`);
  await page.locator(".mv-type-head").first().waitFor();
  const orderCount = async () => Number((await page.locator(".mv-type-head").first().innerText()).match(/\d+/)?.[0] ?? NaN);
  const countBecomes = async (n, what) => {
    for (let tries = 0; tries < 40 && (await orderCount()) !== n; tries++) await page.waitForTimeout(250);
    assert.equal(await orderCount(), n, what);
  };
  const before = await orderCount();
  assert.ok(Number.isFinite(before), "the playground's orders count");
  // New order: the button shows it's working at once, then the sentence, and the count goes up by one.
  const newOrder = stripButton("New order");
  // The list names orders by their ID, which the answer carries.
  const plankHeight = () => strip.evaluate((plank) => plank.getBoundingClientRect().height);
  const plankHeightBefore = await plankHeight();
  const [placedReply] = await Promise.all([page.waitForResponse((r) => r.url().endsWith("/api/mutation")), newOrder.click()]);
  const placedId = (await placedReply.json()).value?.orderId;
  await page.waitForFunction(() => /Placed an order for|full/.test(document.querySelector(".pg-said").textContent));
  const answerShown = await said.evaluate((answer) => ({ width: answer.getBoundingClientRect().width, background: getComputedStyle(answer).backgroundColor }));
  assert.ok(answerShown.width > 40 && answerShown.background !== "rgba(0, 0, 0, 0)", `the answer should show on its slate: ${JSON.stringify(answerShown)}`);
  assert.equal(await plankHeight(), plankHeightBefore, "the plank changed height when the answer arrived at 1440px");
  const placedText = await said.textContent();
  const placed = placedText.match(/^Placed an order for (\w+)\.$/)?.[1];
  assert.ok(placed, `New order should place an order with room to spare, and said: ${placedText}`);
  assert.equal(await newOrder.getAttribute("aria-busy"), "false", "New order stays working");
  await countBecomes(before + 1, "New order should add one order");
  await shot("playground-new-order");
  // Opening that order offers Remove this order and Skip its wait; removing it takes the count back.
  await page.goto(`${base}/playground#/t/orders`);
  await page.locator(`.mv-rows a[href="#/r/orders/${placedId}"]`).click();
  await page.waitForFunction(() => location.hash.startsWith("#/r/orders/"));
  await stripButton("Remove this order").waitFor();
  assert.equal(await stripButton("Skip its wait").count(), 1, "an open order should offer Skip its wait");
  await page.waitForTimeout(800);
  await shot("playground-order-open");
  await stripButton("Remove this order").click();
  await page.waitForFunction((name) => document.querySelector(".pg-said").textContent === `Removed ${name}'s order.`, placed);
  await page.waitForFunction(() => location.hash === "#/t/orders");
  assert.equal(await stripButton("Remove this order").count(), 0, "Remove this order should go with the order");
  await page.goto(`${base}/playground#/`);
  await page.locator(".mv-type-head").first().waitFor();
  await countBecomes(before, "removing the order should take the count back");

  // Keep it moving, on faked answers: it shows it's on, says each move, and one click stops it. A hidden tab stops it too.
  const fakeMove = (route) =>
    route.request().postDataJSON()?.path === "playground:nextMove"
      ? route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "success", value: { ok: true, said: "Sam started Ava's tea." }, logLines: [] }) })
      : route.abort();
  await page.route("**/api/mutation", fakeMove);
  const moving = stripButton("Keep it moving");
  await moving.click();
  await page.waitForFunction(() => document.querySelector(".pg-said").textContent === "Sam started Ava's tea.");
  assert.equal(await moving.getAttribute("aria-pressed"), "true");
  assert.equal(await said.getAttribute("aria-live"), "off", "the strip shouldn't read out every move while it keeps moving");
  await shot("playground-keep-moving");
  await moving.click();
  assert.equal(await moving.getAttribute("aria-pressed"), "false");
  assert.equal(await said.textContent(), "Stopped moving.");
  assert.equal(await said.getAttribute("aria-live"), "polite");
  await moving.click();
  await page.waitForFunction(() => document.querySelector(".pg-said").textContent === "Sam started Ava's tea.");
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  assert.equal(await moving.getAttribute("aria-pressed"), "false", "a hidden tab should stop Keep it moving");
  assert.equal(await said.textContent(), "Stopped moving while the tab was hidden.");
  await page.evaluate(() => delete document.hidden);
  await page.unroute("**/api/mutation", fakeMove);

  // A call that fails says so, and leaves every button usable; so does a backend without these functions.
  await page.route("**/api/mutation", async (route) => {
    await new Promise((done) => setTimeout(done, 700));
    await route.abort();
  });
  await stripButton("Next move").click();
  // Working at once, before any answer.
  assert.equal(await stripButton("Next move").getAttribute("aria-busy"), "true", "Next move should show it's working at once");
  assert.equal(await strip.locator(".pg-button.working .pg-dots").count(), 1);
  await page.waitForFunction(() => /Couldn't reach the playground's backend/.test(document.querySelector(".pg-said").textContent));
  await shot("playground-failed");
  await page.unroute("**/api/mutation");
  await page.route("**/api/mutation", (route) =>
    route.fulfill({ contentType: "application/json", body: JSON.stringify({ status: "error", errorMessage: "Server Error\nCould not find public function for 'playground:nextMove'.\n" }) }),
  );
  await stripButton("Next move").click();
  await page.waitForFunction(() => /isn't up to date/.test(document.querySelector(".pg-said").textContent));
  await page.unroute("**/api/mutation");
  assert.deepEqual(await strip.locator("button[aria-busy='true']").count(), 0, "a playground button stayed working after a failure");
  assert.ok(await stripButton("Next move").isEnabled());

  assert.deepEqual(errors, []);
  // Figures carry no caption strip and never show scroll bars of their own (the diagram fits its width).
for (const path of ["/", "/guide/viewer"]) {
  await page.goto(`${base}${path}`);
  await page.waitForSelector(".doc-figure-body");
  assert.equal(await page.locator(".doc-figure figcaption").count(), 0, `figure caption came back on ${path}`);
  const scrolls = await page.evaluate(() => [...document.querySelectorAll(".doc-figure-body")].map((el) => getComputedStyle(el).overflow).filter((o) => /auto|scroll/.test(o)));
  assert.deepEqual(scrolls, [], `a figure on ${path} can show scroll bars`);
}

/** Page 3's notes, each by its label: the source line its first number names, read from the page's .mdx. */
const PAGE_3_NOTES_LAND_ON = (() => {
  const source = readFileSync(new URL("../src/guide/03-rules.mdx", import.meta.url), "utf8");
  const code = source.split("```ts\n")[1].split("\n```")[0].split("\n");
  return Object.fromEntries([...source.matchAll(/\{ lines: \[(\d+), \d+\], label: "([^"]+)"/g)].map(([, first, label]) => [label, code[first - 1].trim()]));
})();
assert.equal(Object.keys(PAGE_3_NOTES_LAND_ON).length, 7, "page 3's notes, read from its source");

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
  // A note is drawn when it's seen on a frame, so each step waits for the frames after its scroll, however slow they are.
  for (let y = 0; y < 3000; y += 250) {
    await moving.evaluate((y) => new Promise((done) => (scrollTo(0, y), requestAnimationFrame(() => requestAnimationFrame(done)))), y);
    await moving.waitForTimeout(60);
  }
  await moving.waitForTimeout(500);
  const notes = await moving.evaluate(() => ({
    key: document.querySelectorAll(".chalk-notes-key li").length,
    braces: document.querySelectorAll(".chalk-brace").length,
    lit: document.querySelectorAll(".chalk-lines").length,
    unlit: [...document.querySelectorAll(".chalk-lines:not(.in), .chalk-brace:not(.in)")].length,
    outside: [...document.querySelectorAll(".chalk-brace-label b")].map((b) => b.getBoundingClientRect()).filter((r) => r.right > innerWidth || r.left < 0).length,
    // The code line at the top of each note's brace, by its label.
    landed: Object.fromEntries(
      [...document.querySelectorAll(".chalk-brace")].map((brace) => {
        const top = brace.getBoundingClientRect().top;
        const line = [...document.querySelectorAll(".chalk-notes code .line")].find((each) => Math.abs(each.getBoundingClientRect().top - top) < 4);
        return [brace.querySelector(".chalk-brace-label > span").textContent, line?.textContent.trim() ?? null];
      }),
    ),
    means: (() => {
      const brace = [...document.querySelectorAll(".chalk-brace")].find((el) => el.textContent.includes("what it means, for humans"));
      if (!brace) return null;
      const label = brace.querySelector(".chalk-brace-label").getBoundingClientRect();
      const top = brace.getBoundingClientRect().top;
      const line = [...document.querySelectorAll(".chalk-notes code .line")].find((each) => Math.abs(each.getBoundingClientRect().top - top) < 4);
      const block = document.querySelector(".chalk-notes .code-block").getBoundingClientRect();
      const others = [...document.querySelectorAll(".chalk-brace-label")].filter((el) => !brace.contains(el)).map((el) => el.getBoundingClientRect());
      const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
      return { in: brace.classList.contains("in"), line: line?.textContent ?? "", inside: label.right <= block.right, overlaps: others.some((other) => hit(label, other)) };
    })(),
  }));
  assert.equal(notes.key, 7, `chalk note key at ${width}px`);
  assert.equal(notes.braces, 7, `chalk notes drawn at ${width}px`);
  assert.equal(notes.lit, 7, `chalk note highlights at ${width}px`);
  // The note on the waiting state's description is drawn, from the end of its line, and lights that line.
  assert.ok(notes.means?.in && /description: "Paid for, and in the queue to be made\."/.test(notes.means.line), `the descriptions note isn't drawn on the waiting state's description at ${width}px (${JSON.stringify(notes.means)})`);
  if (width === 1440) assert.ok(notes.means.inside && !notes.means.overlaps, `the descriptions note runs out of the code or into another note at 1440px (${JSON.stringify(notes.means)})`);
  // Each note starts on the line its numbers name in the page's source, where the file-name comment is line 1.
  assert.deepEqual(notes.landed, PAGE_3_NOTES_LAND_ON, `page 3's notes moved off their code at ${width}px`);
  assert.equal(notes.unlit, 0, `chalk notes never drew in at ${width}px`);
  assert.equal(notes.outside, 0, `a chalk note number is off screen at ${width}px`);
  assert.deepEqual(pageErrors, []);
  await moving.close();
}

console.log("PASS: 6 guide pages, visible step numbers at 1280/1440/2400px, mobile nav & zero overflow at 320/390px, Prev/Next & history, legacy redirects (the diagrams page to the viewer's), unified Reference layout, page 1's made-up orders (moves every 1 to 2s on the drawing and in the list, lit arrow and row flash, pause and play, waits off screen and in a hidden tab, no layout shift, steps one move a click under reduced motion, fits 320/390px, static label, no live region), page 2's tea-order sketch (six states, three waits, restacked at 320/390px), page 2's video (nothing from YouTube before the click, local poster, title link, the nocookie player at once after it), page 3's chalk notes on their source lines with the descriptions note, code boxes' file-name headers (the name and its note without colon or brackets, not in the code or copied, read once before the code, the copy button in the row and clear of the code, none on a box without one or for a name mid-block, nothing off the side at 390/320px), diagram pans that end wherever the button comes up (below, beside, fast, outside the window, on blur), opening a state widens a figure into the margin, the figures' resize grip (drag, keys, double-click reset, board edge, phone height only), page 1's figure starting wider at 1440px with its hint showing (column width at 390px), diagram zoom (wheel when armed, page scroll when not, ctrl+wheel and two-finger touch pinch, one finger scrolls, 0.5x to 3x limits, drag distance when zoomed, Back to the middle, no reflow, WebKit wheel and synthetic Safari gestures), copy that says when it failed, the Examples (in the Reference's nav after Patterns; five cards, each drawn from its machine, hidden from screen readers, inert, one link and one Tab stop; tea across the top and two by two under it; the examples folder link; each page's sections in order, a live diagram per machine that opens a state, its rules from defineMachine, its files and folder on GitHub; one column, vertical diagrams, rules scrolling inside their block and nothing off the side at 390/320px; WebKit), the loading intro (over the page from its first frame, gone within 2.5s, ended at once by a click, a key or the wheel that still does its job, again on a reload and on an address opened directly, never on moving between pages, none with reduced motion, gone without a canvas, nothing off the side at 390px, WebKit), Playground, the playground's buttons (no paragraph over them; on an oak plank that starts where the top bar ends; all there at 1440/390/320px, 44px tall, no sideways overflow; one row at 390/320px whose last button comes into view on focus; the empty answer drawn as nothing wide and as an empty slate on a phone; the plank's height unchanged when the answer arrives at 1440px; New order adds one and says so, its order offers Remove this order and Skip its wait, and removing it takes the count back; Keep it moving shows it's on, stops on a click and in a hidden tab; working at once; a failed call and an out-of-date backend each said, with every button usable), and chalkboard-theme isolation.");
} finally {
  await browser.close();
}
