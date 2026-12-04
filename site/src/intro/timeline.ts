// The loading intro's timeline, as a pure function of the time since its first frame: two board erasers
// swing in and tap, bounce apart, and clap, which lets the chalk dust out; the bare board over the page
// fades as a haze of dust fills the screen and clears. `Intro.tsx` draws it, `dust.ts` draws the dust.

/** The first tap, with a small puff. */
export const TAP = 240;
/** The second tap, the clap that lets the cloud out. */
export const CLAP = 480;
/** The page is fully there. */
export const SHOWN = 1110;
/** The last of the dust is gone. */
export const END = 1850;
/** Whatever happens, everything is gone by then. */
export const HARD_STOP = 2500;

/** An eraser stood on end, before scaling: its wooden back, felt and chalky face, side by side. */
export const ERASER = { width: 58, height: 156 };

/** The window, and what follows from its size: how big the erasers and the dust are, and where they meet. */
export type Stage = { width: number; height: number; s: number; k: number; cx: number; cy: number };

export function stage(width: number, height: number): Stage {
  return {
    width,
    height,
    s: clamp(Math.min(height / 640, width / 380), 0.75, 1.5),
    k: clamp(Math.sqrt(width * height) / 740, 0.6, 1.6),
    cx: width / 2,
    cy: height * 0.46,
  };
}

/** Everything at one moment. Filled in place, so a frame makes no new objects. */
export type Moment = {
  /** The bare board over the page: 1 hides it, 0 shows it. */
  cover: number;
  /** The chalk haze over the whole screen. */
  haze: number;
  /** Half the gap between the erasers' faces, in px. */
  apart: number;
  /** The left eraser's turn, in radians; the right one mirrors it. */
  turn: number;
  /** How far the erasers have dropped, in px. */
  drop: number;
  /** The erasers' opacity. */
  erasers: number;
  /** Ms since the first tap and since the clap, negative before them. */
  tap: number;
  clap: number;
  done: boolean;
};

export const blank = (): Moment => ({ cover: 1, haze: 0, apart: 0, turn: 0, drop: 0, erasers: 1, tap: -1, clap: -1, done: false });

/** Half a gap wide enough to put both erasers out of sight, turned as they come in. */
const offstage = (at: Stage) => at.cx + (ERASER.width + 40) * at.s;
const clamp = (x: number, low = 0, high = 1) => Math.min(high, Math.max(low, x));
const out3 = (x: number) => 1 - (1 - x) ** 3;
const in3 = (x: number) => x * x * x;
const inOut3 = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);

export function moment(t: number, at: Stage, into: Moment = blank()): Moment {
  const { s } = at;
  const clap = t - CLAP;
  into.tap = t - TAP;
  into.clap = clap;
  into.done = t >= END;
  into.drop = 0;
  into.erasers = 1;
  if (t < TAP) {
    // In from both sides, from just out of sight, faster and faster, turning square as they meet.
    const k = clamp(t / TAP);
    into.apart = offstage(at) * (1 - in3(k));
    into.turn = 0.3 * (1 - k);
  } else if (t < CLAP) {
    // A bounce apart and back.
    const k = Math.sin((Math.PI * (t - TAP)) / (CLAP - TAP));
    into.apart = 46 * s * k;
    into.turn = -0.09 * k;
  } else {
    // A recoil, tipping back, then away the way they came, faster and faster, sagging a little.
    const away = clamp((clap - 120) / 220);
    into.apart = 56 * s * out3(clamp(clap / 170)) + offstage(at) * in3(away);
    into.turn = -0.14 * out3(clamp(clap / 220)) + 0.3 * in3(away);
    into.drop = 0.0006 * Math.max(0, clap - 190) ** 2 * s;
    into.erasers = away < 1 ? 1 : 0;
  }
  into.cover = 1 - out3(clamp((clap - 110) / (SHOWN - CLAP - 110)));
  into.haze = clap < 0 ? 0 : clap < 130 ? 0.6 * out3(clap / 130) : 0.6 * (1 - inOut3(clamp((clap - 130) / 760)));
  return into;
}
