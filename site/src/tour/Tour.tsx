// One page that builds Let's Build It's version machine step by step, with the
// picture beside it following along (Stage).
import { useEffect, useState, type ReactNode } from "react";
import { mdxComponents, ReferenceNav } from "../Reference";
import { Stage } from "./Stage";
import Content from "./tour.mdx";

export const STEPS = ["The states", "The rules", "The project", "Calling it", "The diagram", "What it means", "The viewer"];

export function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <section className="step" data-step={n} id={`step-${n}`}>
      <h2>
        <span className="step-n">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** The step whose heading has passed 40% of the window, or the first. */
function useStep() {
  const [step, setStep] = useState(1);
  useEffect(() => {
    const check = () => {
      const line = innerHeight * 0.4;
      let now = 1;
      for (const each of document.querySelectorAll<HTMLElement>(".step")) if (each.getBoundingClientRect().top < line) now = Number(each.dataset.step);
      setStep(now);
    };
    check();
    addEventListener("scroll", check, { passive: true });
    addEventListener("resize", check);
    return () => {
      removeEventListener("scroll", check);
      removeEventListener("resize", check);
    };
  }, []);
  return step;
}

export function Tour() {
  const step = useStep();
  return (
    <div className="tour">
      <aside className="tour-side">
        <ol className="tour-steps">
          {STEPS.map((title, index) => (
            <li key={title} className={index + 1 === step ? "now" : index + 1 < step ? "done" : undefined}>
              <a href={`#step-${index + 1}`} title={title}>
                <span className="tour-n">{index + 1}</span>
                <span className="tour-name">{title}</span>
              </a>
            </li>
          ))}
        </ol>
        <div className="tour-more">
          <span>Outside the tour</span>
          <ReferenceNav />
        </div>
      </aside>
      <article className="prose tour-text">
        <Content components={{ ...mdxComponents, Step }} />
      </article>
      <div className="tour-stage">
        <Stage step={step} />
      </div>
    </div>
  );
}
