// The chalk dust the intro's erasers let out: soft puffs and fine specks, made once from a seed, then drawn
// at any moment from their age alone. Two flat faces meeting squirt most of it up and down the seam.

export type Grain = { turn: number; speed: number; size: number; life: number; delay: number; alpha: number; off: number; fall: number };
type Spec = { speed: [number, number]; size: [number, number]; life: [number, number]; alpha: [number, number] };

/** How long after its tap a grain may start, ms. */
const DELAY = 70;
/** How quickly the dust slows, ms. */
const SLOW = 210;

export const PUFF: Spec = { speed: [0.3, 2.9], size: [36, 130], life: [520, 1150], alpha: [0.12, 0.42] };
export const SPECK: Spec = { speed: [0.5, 3.2], size: [0.9, 2.4], life: [600, 1300], alpha: [0.5, 0.95] };
/** The first tap's puff: a small one. */
export const TAP_PUFF: Spec = { speed: [0.1, 0.9], size: [14, 44], life: [380, 820], alpha: [0.18, 0.5] };
export const TAP_SPECK: Spec = { speed: [0.25, 1.3], size: [0.8, 1.8], life: [400, 900], alpha: [0.5, 0.9] };

/** The last moment any grain of a spec is seen, ms after its tap. */
export const lasts = (spec: Spec) => DELAY + spec.life[1];

/** A small seeded random number generator (mulberry32), so the cloud is the same every time. */
export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function grains(seed: number, count: number, spec: Spec): Grain[] {
  const r = seeded(seed);
  const pick = (range: [number, number]) => range[0] + r() * (range[1] - range[0]);
  return Array.from({ length: count }, () => {
    const way = r();
    const turn = way < 0.32 ? -Math.PI / 2 + (r() - 0.5) * 1.3 : way < 0.56 ? Math.PI / 2 + (r() - 0.5) * 1.3 : r() * Math.PI * 2;
    return { turn, speed: pick(spec.speed), size: pick(spec.size), life: pick(spec.life), delay: r() * DELAY, alpha: pick(spec.alpha), off: (r() - 0.5) * 2, fall: r() };
  });
}

/** One soft, lumpy puff, drawn once and stamped for every puff. */
export function puffSprite(): HTMLCanvasElement {
  const sprite = document.createElement("canvas");
  sprite.width = sprite.height = 128;
  const g = sprite.getContext("2d");
  if (!g) return sprite;
  const r = seeded(5);
  for (let i = 0; i < 7; i++) {
    const [x, y, radius] = i === 0 ? [64, 64, 64] : [64 + (r() - 0.5) * 44, 64 + (r() - 0.5) * 44, 22 + r() * 18];
    const glow = g.createRadialGradient(x, y, 0, x, y, radius);
    glow.addColorStop(0, `rgba(246, 243, 232, ${i === 0 ? 0.6 : 0.3})`);
    glow.addColorStop(0.5, `rgba(246, 243, 232, ${i === 0 ? 0.32 : 0.15})`);
    glow.addColorStop(1, "rgba(246, 243, 232, 0)");
    g.fillStyle = glow;
    g.fillRect(0, 0, 128, 128);
  }
  return sprite;
}

/** Puffs `age` ms after their tap at (cx, cy): they slow, rise a little, swell and fade. */
export function drawPuffs(ctx: CanvasRenderingContext2D, sprite: HTMLCanvasElement, puffs: Grain[], age: number, cx: number, cy: number, k: number, seam: number) {
  for (const p of puffs) {
    const a = age - p.delay;
    if (a <= 0 || a >= p.life) continue;
    const u = a / p.life;
    const dist = p.speed * SLOW * (1 - Math.exp(-a / SLOW)) * k;
    const x = cx + Math.cos(p.turn) * dist;
    const y = cy + p.off * seam + Math.sin(p.turn) * dist - 0.018 * a * k;
    const radius = p.size * k * (1 + 1.7 * u);
    ctx.globalAlpha = p.alpha * (1 - u) ** 1.4 * Math.min(1, a / 90);
    ctx.drawImage(sprite, x - radius, y - radius, radius * 2, radius * 2);
  }
  ctx.globalAlpha = 1;
}

/** Specks `age` ms after their tap: they fly further, then fall. */
export function drawSpecks(ctx: CanvasRenderingContext2D, specks: Grain[], age: number, cx: number, cy: number, k: number, seam: number) {
  for (const p of specks) {
    const a = age - p.delay;
    if (a <= 0 || a >= p.life) continue;
    const dist = p.speed * SLOW * 1.5 * (1 - Math.exp(-a / (SLOW * 1.5))) * k;
    const x = cx + Math.cos(p.turn) * dist;
    const y = cy + p.off * seam + Math.sin(p.turn) * dist + 0.00022 * a * a * (0.4 + p.fall) * k;
    const side = p.size * Math.max(0.8, k);
    ctx.globalAlpha = p.alpha * (1 - a / p.life);
    ctx.fillRect(x - side / 2, y - side / 2, side, side);
  }
  ctx.globalAlpha = 1;
}
