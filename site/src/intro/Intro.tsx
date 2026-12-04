// The loading intro: two board erasers tap together twice, the second lets out a cloud of chalk dust, and the
// page comes up through it. It plays each time the site loads (a first visit, a refresh, an address opened
// directly) and never on moving between its pages, which don't reload. Never with reduced motion. It only lies
// over the page, which is there underneath from the start; any press ends it at once and still reaches the page.
// `timeline.ts` says where everything is when.
import { useEffect, useRef, useState } from "react";
import { PUFF, SPECK, TAP_PUFF, TAP_SPECK, drawPuffs, drawSpecks, grains, puffSprite } from "./dust";
import { ERASER, HARD_STOP, blank, moment, stage } from "./timeline";

const PRESSES = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
/** The canvases' pixel ratios: the soft puffs are drawn small and stretched, the fine specks sharp, within a budget. */
const PUFF_RATIO = 0.5;
const SPECK_PIXELS = 3_500_000;

function wanted() {
  try {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    // The site's own checks set this before the page's scripts, so every page they open is there at once.
    return (window as { __skipIntro?: boolean }).__skipIntro !== true;
  } catch {
    return false;
  }
}

export function Intro() {
  const [on, setOn] = useState(wanted);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!on) return;
    const end = () => setOn(false);
    let raf = 0;
    let stop = 0;
    const arm = () => {
      if (!document.hidden && !stop) stop = window.setTimeout(end, HARD_STOP);
    };
    const quit = () => {
      cancelAnimationFrame(raf);
      clearTimeout(stop);
      document.removeEventListener("visibilitychange", arm);
      for (const press of PRESSES) removeEventListener(press, end, true);
    };
    // A tab opened in the background waits, and plays when it's first seen.
    arm();
    document.addEventListener("visibilitychange", arm);
    for (const press of PRESSES) addEventListener(press, end, { capture: true, passive: true });
    try {
      const [cover, haze, left, right, puffCanvas, speckCanvas] = [...box.current!.children] as [HTMLElement, HTMLElement, HTMLElement, HTMLElement, HTMLCanvasElement, HTMLCanvasElement];
      const puffs = puffCanvas.getContext("2d");
      const specks = speckCanvas.getContext("2d");
      if (!puffs || !specks) throw new Error("no canvas");
      const sprite = puffSprite();
      const area = Math.min(1.6, Math.max(0.5, (innerWidth * innerHeight) / (1440 * 900)));
      const dust = {
        puffs: grains(7, Math.round(80 * Math.sqrt(area)), PUFF),
        specks: grains(11, Math.round(170 * area), SPECK),
        tapPuffs: grains(3, 30, TAP_PUFF),
        tapSpecks: grains(13, 40, TAP_SPECK),
      };
      const scene = blank();
      let at = stage(innerWidth, innerHeight);
      let start = -1;
      const fit = () => {
        at = stage(innerWidth, innerHeight);
        const sharp = Math.min(devicePixelRatio || 1, 2, Math.sqrt(SPECK_PIXELS / (at.width * at.height)));
        for (const [canvas, ctx, ratio] of [[puffCanvas, puffs, PUFF_RATIO], [speckCanvas, specks, sharp]] as const) {
          canvas.width = Math.round(at.width * ratio);
          canvas.height = Math.round(at.height * ratio);
          ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
          ctx.fillStyle = "#faf8f0";
        }
        box.current!.style.setProperty("--s", String(at.s));
      };
      const place = (eraser: HTMLElement, side: -1 | 1) => {
        const x = at.cx + side * (scene.apart + (ERASER.width / 2) * at.s);
        eraser.style.transform = `translate(${x}px, ${at.cy + scene.drop}px) translate(-50%, -50%) rotate(${side * scene.turn}rad) scaleX(${-side})`;
        eraser.style.opacity = String(scene.erasers);
      };
      const frame = (time: number) => {
        try {
          if (start < 0) start = time;
          moment(time - start, at, scene);
          if (scene.done) return end();
          cover.style.opacity = String(scene.cover);
          haze.style.opacity = String(scene.haze);
          place(left, -1);
          place(right, 1);
          const seam = 70 * at.s;
          if (scene.tap > 0) {
            puffs.clearRect(0, 0, at.width, at.height);
            specks.clearRect(0, 0, at.width, at.height);
            drawPuffs(puffs, sprite, dust.tapPuffs, scene.tap, at.cx, at.cy, at.k, seam);
            drawSpecks(specks, dust.tapSpecks, scene.tap, at.cx, at.cy, at.k, seam);
          }
          if (scene.clap > 0) {
            drawPuffs(puffs, sprite, dust.puffs, scene.clap, at.cx, at.cy, at.k, seam);
            drawSpecks(specks, dust.specks, scene.clap, at.cx, at.cy, at.k, seam);
          }
          raf = requestAnimationFrame(frame);
        } catch {
          end();
        }
      };
      fit();
      addEventListener("resize", fit);
      raf = requestAnimationFrame(frame);
      return () => {
        quit();
        removeEventListener("resize", fit);
      };
    } catch {
      quit();
      end();
    }
  }, [on]);

  if (!on) return null;
  return (
    <div className="intro" ref={box} aria-hidden="true">
      <div className="intro-cover" />
      <div className="intro-haze" />
      <div className="intro-eraser" />
      <div className="intro-eraser" />
      <canvas className="intro-dust" />
      <canvas className="intro-dust" />
    </div>
  );
}
