import { describe, expect, it } from "vitest";
import { PUFF, SPECK, TAP_PUFF, TAP_SPECK, grains, lasts } from "./dust";
import { CLAP, END, ERASER, SHOWN, TAP, moment, stage } from "./timeline";

const screens = [stage(320, 568), stage(390, 844), stage(1440, 900), stage(2400, 1350)];
const every = (from: number, to: number, step = 5) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, i) => from + i * step);

describe("the loading intro's timeline", () => {
  it("brings the erasers in from out of sight", () => {
    for (const at of screens) {
      const start = moment(0, at);
      // The left eraser's nearest corner, turned, is still left of the window.
      const reach = (ERASER.width * at.s * Math.cos(start.turn) + ERASER.height * at.s * Math.sin(start.turn)) / 2;
      expect(at.cx - start.apart - (ERASER.width / 2) * at.s + reach).toBeLessThan(0);
    }
  });

  it("taps twice, at the tap and at the clap, and nowhere else", () => {
    const at = stage(1440, 900);
    expect(moment(TAP, at).apart).toBeCloseTo(0, 6);
    expect(moment(CLAP, at).apart).toBeCloseTo(0, 6);
    for (const t of every(0, CLAP + 600)) if (t !== TAP && t !== CLAP) expect(moment(t, at).apart, `at ${t}ms`).toBeGreaterThan(0);
    // The bounce between them opens a real gap.
    expect(moment((TAP + CLAP) / 2, at).apart).toBeGreaterThan(40);
  });

  it("keeps the page covered until the clap, with no haze before it", () => {
    const at = stage(1440, 900);
    for (const t of every(0, CLAP)) {
      expect(moment(t, at).cover, `at ${t}ms`).toBe(1);
      expect(moment(t, at).haze, `at ${t}ms`).toBe(0);
    }
    expect(moment(CLAP + 130, at).haze).toBeCloseTo(0.6, 6);
  });

  it("shows the page fully by about 1.1 seconds", () => {
    expect(SHOWN).toBeLessThanOrEqual(1120);
    expect(moment(SHOWN, stage(1440, 900)).cover).toBe(0);
    expect(moment(SHOWN - 100, stage(1440, 900)).cover).toBeGreaterThan(0);
  });

  it("has everything clear at the end, the dust too", () => {
    for (const at of screens) {
      const last = moment(END, at);
      expect(last).toMatchObject({ cover: 0, haze: 0, erasers: 0, done: true });
      expect(moment(END - 1, at).done).toBe(false);
    }
    expect(TAP + Math.max(lasts(TAP_PUFF), lasts(TAP_SPECK))).toBeLessThanOrEqual(END);
    expect(CLAP + Math.max(lasts(PUFF), lasts(SPECK))).toBeLessThanOrEqual(END);
    for (const grain of [...grains(7, 300, PUFF), ...grains(11, 300, SPECK)]) expect(CLAP + grain.delay + grain.life).toBeLessThanOrEqual(END);
  });

  it("fills in the moment it's given, so a frame makes nothing new", () => {
    const at = stage(1440, 900);
    const into = moment(0, at);
    expect(moment(700, at, into)).toBe(into);
    expect(into.clap).toBe(700 - CLAP);
  });
});
