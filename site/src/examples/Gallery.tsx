// The Examples page: a card per shown example (scenarios.ts), each a small drawing of its machine and one link to
// its page. The first, the tea order the guide teaches with, spans the grid. Where the prose column is narrow for
// two columns of cards, the grid takes some of the open board to its right, as the guide's figures do.
import { useRef, type CSSProperties } from "react";
import { DocsLayout } from "../guide/DocsLayout";
import { useBoardRoom } from "../guide/Figure";
import { Link } from "../router";
import { CardPicture } from "./CardPicture";
import { machinesOf } from "./manifests";
import { githubFolder, scenarios } from "./scenarios";

/** The most of the open board to its right the grid takes. */
const MOST_WIDER = 240;

export function Gallery() {
  const grid = useRef<HTMLUListElement>(null);
  const { right } = useBoardRoom(grid);
  const style = { "--grid-extra": `${Math.min(MOST_WIDER, right)}px` } as CSSProperties;
  return (
    <DocsLayout path="/examples">
      <h1>Examples</h1>
      <p className="example-lede">Five things built with the library, each drawn from the rules it runs. Open one for its diagram, what it shows, and its code.</p>
      <ul ref={grid} className="example-cards" style={style}>
        {scenarios.map((scenario) => {
          const all = machinesOf(scenario);
          return (
            <li key={scenario.id} className="example-card" data-example={scenario.id}>
              <div className="example-card-pic">
                <CardPicture manifest={all[0]} all={all} />
                {all.length > 1 && <span className="example-count">{all.length} machines</span>}
              </div>
              <div className="example-card-words">
                <h2>
                  <Link href={`/examples/${scenario.id}`} className="example-card-link">
                    {scenario.name}
                  </Link>
                </h2>
                <p>{scenario.line}</p>
                <ul className="example-tags" aria-label="Shows">
                  {scenario.tags.map((tag) => (
                    <li key={tag}>{tag}</li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
      <p className="example-more">
        The repo's{" "}
        <a href={githubFolder("examples")} target="_blank" rel="noreferrer">
          examples folder
        </a>{" "}
        has more: a booking with a waitlist, a support ticket with SLA clocks, a document approval, scheduled publishing, onboarding with KYC, delivery dispatch, and a bigger app on two linked machines.
      </p>
    </DocsLayout>
  );
}
