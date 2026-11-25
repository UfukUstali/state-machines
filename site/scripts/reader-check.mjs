// A narrow check for the chapter reader. Run with utility QoS for Chromium:
// PLAYWRIGHT_FROM=/path/with/node_modules taskpolicy -c utility node site/scripts/reader-check.mjs
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";

const require = createRequire(path.join(process.env.PLAYWRIGHT_FROM ?? process.cwd(), "package.json"));
const { chromium } = require("playwright");
const base = process.env.READER_URL ?? "http://localhost:5193";
const output = process.env.READER_SHOTS ?? "/tmp/state-machines-chapter-check";
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, colorScheme: "light", reducedMotion: "reduce" });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem("machines-viewer:settings:v1", JSON.stringify({ theme: "light", direction: "horizontal", detail: "quiet" })));
  const chapter = (number) => page.getByRole("combobox", { name: "Choose a chapter" }).selectOption(String(number));
  const state = () => page.getByRole("img", { name: /^Current state:/ }).getAttribute("aria-label");
  const shot = (name) => page.screenshot({ path: `${output}/${name}.png`, fullPage: true });
  await page.goto(base);
  await page.getByRole("heading", { level: 1 }).waitFor();
  assert.equal(await page.locator(".read-chapter").count(), 1);
  await page.getByRole("button", { name: "Send SUCCEEDED", exact: true }).click();
  assert.match(await page.locator(".experiment-result").innerText(), /not accepted/);
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  assert.match(await state(), /Current state: building/);
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  assert.match(await page.locator(".experiment-result").innerText(), /not accepted/);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await shot("chapter-1-desktop");

  await page.getByRole("button", { name: "2. The rules" }).click();
  assert.match(page.url(), /#chapter-2$/);
  await page.getByRole("textbox", { name: "Event name" }).fill("START");
  assert.match(await state(), /START/);
  await page.getByRole("button", { name: "Send START", exact: true }).click();
  assert.match(await state(), /Current state: building/);
  await page.getByRole("textbox", { name: "Event name" }).fill("SUCCEEDED");
  assert.equal(await page.getByRole("textbox", { name: "Event name" }).getAttribute("aria-invalid"), "true");
  assert.match(await state(), /START/);
  await page.getByRole("textbox", { name: "Event name" }).fill("START");
  await page.getByRole("combobox", { name: "Target state" }).selectOption("ready");
  await page.getByRole("button", { name: "Send START", exact: true }).click();
  assert.match(await state(), /Current state: ready/);
  await chapter(2);
  await shot("chapter-2-desktop");
  await chapter(3);
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  assert.match(await page.getByLabel("Preview state").innerText(), /"attempt": 3/);
  assert.match(await page.locator(".experiment-result").innerText(), /All three attempts/);
  await shot("chapter-3-desktop");

  await chapter(4);
  await page.clock.install();
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.clock.fastForward(21_000);
  assert.match(await state(), /Current state: noApp/);
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  await page.getByRole("button", { name: "Finish build", exact: true }).click();
  await page.clock.fastForward(21_000);
  assert.match(await state(), /Current state: ready/);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  await page.clock.fastForward(21_000);
  assert.match(await state(), /Current state: timedOut/);
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  await page.getByRole("button", { name: "Jump to deadline", exact: true }).click();
  assert.match(await state(), /Current state: timedOut/);
  await shot("chapter-4-desktop");
  await page.getByRole("button", { name: "Reset", exact: true }).click();
  await page.getByRole("button", { name: "Send BUILD", exact: true }).click();
  await chapter(2);
  await page.clock.fastForward(21_000);
  assert.match(await state(), /Current state: noApp/);
  await page.goBack();
  assert.equal(await page.getByRole("combobox", { name: "Choose a chapter" }).inputValue(), "4");
  await page.goForward();
  assert.equal(await page.getByRole("combobox", { name: "Choose a chapter" }).inputValue(), "2");
  await page.clock.resume();

  for (const width of [320, 390, 1280, 2400]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const number of [1, 2, 3, 4]) {
      await chapter(number);
      await page.waitForTimeout(180);
      const size = await page.evaluate(() => ({ width: innerWidth, page: document.documentElement.scrollWidth }));
      assert.ok(size.page <= size.width, `chapter ${number} overflow at ${width}: ${JSON.stringify(size)}`);
      assert.equal(await page.getByRole("combobox", { name: "Choose a chapter" }).isVisible(), true);
      assert.match(await page.locator(".chapter-picker option:checked").textContent(), new RegExp(`^${number} ·`));
      if (width === 390) await shot(`chapter-${number}-phone`);
    }
  }
  await page.goto(`${base}/example`);
  await page.getByRole("heading", { name: "State machines for Convex", exact: true }).waitFor();
  assert.equal(await page.locator(".reader-site").count(), 0);
  await page.goto(`${base}/#step-4`);
  await page.waitForURL(/\/example#example-4$/);
  await page.getByRole("heading", { name: /^4\. / }).waitFor();
  await page.goto(`${base}/#chapter-3`);
  assert.equal(await page.getByRole("combobox", { name: "Choose a chapter" }).inputValue(), "3");
  assert.match(await page.title(), /^3\. A guard/);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("machines-viewer:settings:v1")).theme), "light");

  // A separate page keeps the local clock test out of the live connection.
  const live = await browser.newPage({ viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce" });
  live.on("pageerror", (error) => errors.push(error.message));
  const mutations = [];
  live.on("websocket", (socket) => socket.on("framesent", ({ payload }) => {
    try { const message = JSON.parse(String(payload)); if (message.type === "Mutation" && message.udfPath === "viewer:send") mutations.push(message); } catch {}
  }));
  await live.goto(`${base}/#chapter-5`);
  const send = live.getByRole("button", { name: /^Send (BUILD|RETRY) to Convex$/ });
  await send.waitFor();
  await send.waitFor({ state: "visible" });
  await live.waitForFunction(() => !document.querySelector(".live-project button")?.disabled, { timeout: 20_000 });
  const selected = await live.getByRole("combobox", { name: "Live project" }).inputValue();
  await send.evaluate((button) => { button.click(); button.click(); });
  await live.locator(".live-result").filter({ hasText: "The row is stored in Convex." }).waitFor({ timeout: 20_000 });
  assert.equal(mutations.length, 1, "a quick double click sent more than one mutation");
  assert.equal(await live.getByRole("combobox", { name: "Live project" }).inputValue(), selected);
  assert.match(await live.locator(".live-result").innerText(), /The row is stored in Convex/);
  await live.getByLabel("State stored in Convex").filter({ hasText: '"kind": "building"' }).waitFor();
  assert.equal(await live.locator(".read-end a.reader-primary").evaluate((link) => getComputedStyle(link).backgroundColor), "rgb(243, 176, 28)");
  await live.screenshot({ path: `${output}/chapter-5-live.png`, fullPage: true });
  // The server's watchdog fails the version and then its project. RETRY must
  // make this demo reusable after the first visitor has already tried BUILD.
  await live.getByLabel("State stored in Convex").filter({ hasText: '"kind": "failed"' }).waitFor({ timeout: 35_000 });
  assert.doesNotMatch(await live.locator(".live-result").innerText(), /→ building/);
  await live.getByRole("button", { name: "Send RETRY to Convex", exact: true }).click();
  await live.getByLabel("State stored in Convex").filter({ hasText: '"kind": "building"' }).waitFor({ timeout: 20_000 });
  assert.equal(await live.getByRole("combobox", { name: "Live project" }).inputValue(), selected);
  assert.equal(mutations.length, 2);
  await live.setViewportSize({ width: 390, height: 1000 });
  assert.ok(await live.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await live.screenshot({ path: `${output}/chapter-5-phone.png`, fullPage: true });
  assert.deepEqual(errors, []);
  console.log("PASS: chapter/history/legacy navigation; rule edits; refusal; guard; timer expiry/exit/reset/unmount; saved settings isolation; 320/390/1280/2400px; full example; live Convex send, server timeout, reusable RETRY, and double-click protection.");
} finally { await browser.close(); }
