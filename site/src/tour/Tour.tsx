import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { mdxComponents } from "../Reference";
import { Link, redirectOldTour } from "../router";
import { Experiment } from "./Experiment";
import { LiveProject } from "./LiveProject";
import Content from "./tour.mdx";

const CHAPTERS = ["A lifecycle", "The rules", "A guard", "A timer", "Running in Convex"];
const CurrentChapter = createContext(1);
function Chapter({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  const chapter = useContext(CurrentChapter);
  return n === chapter ? <section className="read-chapter" aria-labelledby={`chapter-${n}`}>
    <div className="reader-prose"><h1 id={`chapter-${n}`} tabIndex={-1}>{title}</h1></div>{children}
  </section> : null;
}
function Prose({ children }: { children: ReactNode }) { return <div className="reader-prose">{children}</div>; }
function fromHash() {
  const number = Number(location.hash.match(/^#chapter-(\d+)$/)?.[1]);
  return number >= 1 && number <= CHAPTERS.length ? number : 1;
}

export function Tour() {
  const [chapter, setChapter] = useState(fromHash);
  const article = useRef<HTMLElement>(null);
  const focusHeading = useRef(false);
  useEffect(() => {
    const changed = () => { if (!redirectOldTour()) { focusHeading.current = true; setChapter(fromHash()); } };
    addEventListener("popstate", changed);
    addEventListener("hashchange", changed);
    return () => { removeEventListener("popstate", changed); removeEventListener("hashchange", changed); };
  }, []);
  useEffect(() => {
    document.title = `${chapter}. ${CHAPTERS[chapter - 1]} · State machines for Convex`;
    if (focusHeading.current) article.current?.querySelector<HTMLElement>("h1")?.focus({ preventScroll: true });
    focusHeading.current = false;
    scrollTo(0, 0);
  }, [chapter]);
  const navigate = (next: number) => {
    history.pushState(null, "", `#chapter-${next}`);
    focusHeading.current = true;
    setChapter(next);
  };
  return (
    <>
      <a className="reader-skip" href={`#chapter-${chapter}`}>Skip to chapter</a>
      <header className="reader-head">
        <a className="reader-brand" href="https://explained.convex.dev/">Convex <span>explained</span></a>
        <Link className="reader-title" href="/">State machines for Convex</Link>
        <select aria-label="Choose a chapter" className="chapter-picker" value={chapter} onChange={(event) => navigate(Number(event.target.value))}>
          {CHAPTERS.map((title, index) => <option key={title} value={index + 1}>{index + 1} · {title}</option>)}
        </select>
      </header>
      <main ref={article} className="chapter-reader">
        <CurrentChapter.Provider value={chapter}><Content components={{ ...mdxComponents, Chapter, Experiment, LiveProject, Prose }} /></CurrentChapter.Provider>
        <nav className="read-end" aria-label="Chapter navigation">
          <button disabled={chapter === 1} onClick={() => navigate(chapter - 1)}>← Back</button>
          {chapter < CHAPTERS.length ? <button className="reader-primary" onClick={() => navigate(chapter + 1)}>{chapter + 1}. {CHAPTERS[chapter]} →</button> : <Link className="reader-primary" href="/playground">Open the playground →</Link>}
        </nav>
      </main>
      <footer className="reader-footer"><span>Early preview · Library not released yet</span><nav aria-label="More about the library"><Link href="/example">Full example</Link><Link href="/api">Reference</Link><Link href="/playground">Playground</Link></nav></footer>
    </>
  );
}
