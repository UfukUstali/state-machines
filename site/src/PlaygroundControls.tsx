// The playground's buttons, above the viewer: each calls one of the tea example's playground
// mutations (examples/tea/convex/playground.ts) and shows the sentence it answers with. With an
// order open in the viewer, two more act on that order. "Keep it moving" makes the next move every
// 2.5 seconds, for two minutes at most, and only while the tab is showing.
import { anyApi } from "convex/server";
import { useEffect, useRef, useState } from "react";
import { playgroundHttp as http } from "./backend";
import { openOrder } from "./openOrder";

type Said = { ok: boolean; said: string; failed?: true };
type Name = "place" | "nextMove" | "skipWait" | "remove" | "clearFinished" | "startAgain";

// Little chalk-line icons, one per button, drawn in the button's own colour.
const ICONS: Record<Name, string> = {
  // A cup with steam.
  place: "M5 10h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 11.5h1.5a2.2 2.2 0 0 1 0 4.4H16M8.5 3.5c-.8 1 .8 2 0 3M12 3.5c-.8 1 .8 2 0 3",
  // A step forward.
  nextMove: "M4 12h13M12 6.5l5.5 5.5-5.5 5.5M20.5 6v12",
  // Fast forward.
  skipWait: "M3.5 6.5 11 12l-7.5 5.5zM12.5 6.5 20 12l-7.5 5.5z",
  // A board eraser wiping.
  clearFinished: "M4 13.5 12.5 5l6.5 6.5-8.5 8.5H6.5L4 17.5zM8.5 9l6.5 6.5M11 20h9",
  // Round again.
  startAgain: "M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4 4v4h4",
  // A bin.
  remove: "M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 12.5h9l1-12.5M10.5 10.5v6M13.5 10.5v6",
};

function Icon({ d }: { d: string }) {
  return (
    <svg className="pg-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );
}

const MOVE_EVERY_MS = 2_500;
const MOVE_FOR_MS = 2 * 60_000;
/** A call that hasn't answered by then counts as unreachable, so no button stays working. */
const ANSWER_WITHIN_MS = 15_000;

const OUTDATED: Said = { ok: false, said: "The playground's backend isn't up to date: it doesn't have these buttons yet.", failed: true };
const UNREACHABLE: Said = { ok: false, said: "Couldn't reach the playground's backend. Try again in a moment.", failed: true };

async function call(name: Name, args: Record<string, string> = {}): Promise<Said> {
  if (!http) return { ok: false, said: "The playground's backend isn't set up.", failed: true };
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("No answer in time.")), ANSWER_WITHIN_MS)));
    const answer: unknown = await Promise.race([http.mutation(anyApi.playground[name], args, { skipQueue: true }), late]);
    return answer && typeof (answer as Said).said === "string" ? (answer as Said) : OUTDATED;
  } catch (error) {
    return /Could not find public function/i.test(String(error)) ? OUTDATED : UNREACHABLE;
  } finally {
    clearTimeout(timer);
  }
}

/** The order open in the viewer, as its hash changes. */
function useOpenOrder() {
  const [order, setOrder] = useState(() => openOrder(window.location.hash));
  useEffect(() => {
    const changed = () => setOrder(openOrder(window.location.hash));
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return order;
}

export function PlaygroundControls() {
  const order = useOpenOrder();
  const [said, setSaid] = useState("");
  const [working, setWorking] = useState<string[]>([]);
  const [moving, setMoving] = useState(false);
  // Read in the click handlers, so a second click on a working button is ignored without waiting for a render.
  const busy = useRef(new Set<string>());
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);

  const press = async (key: string, name: Name, args?: Record<string, string>) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    setWorking([...busy.current]);
    const answer = await call(name, args);
    busy.current.delete(key);
    if (!alive.current) return;
    setWorking([...busy.current]);
    setSaid(answer.said);
    // A removed order's page would show nothing: back to the orders.
    if (name === "remove" && answer.ok) window.location.hash = "#/t/orders";
  };

  useEffect(() => {
    if (!moving) return;
    const started = Date.now();
    let [inFlight, stopped] = [false, false];
    const stop = (why: string) => {
      stopped = true;
      setMoving(false);
      setSaid(why);
    };
    const tick = async () => {
      if (stopped || inFlight) return;
      if (Date.now() - started >= MOVE_FOR_MS) return stop("Stopped moving after two minutes.");
      inFlight = true;
      const answer = await call("nextMove");
      inFlight = false;
      if (stopped) return;
      if (answer.failed) return stop(answer.said);
      setSaid(answer.said);
    };
    const hidden = () => document.hidden && stop("Stopped moving while the tab was hidden.");
    void tick();
    const every = setInterval(() => void tick(), MOVE_EVERY_MS);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      stopped = true;
      clearInterval(every);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [moving]);

  const button = (key: string, label: string, name: Name, args?: Record<string, string>) => {
    const on = working.includes(key);
    return (
      <button type="button" className={`pg-button${on ? " working" : ""}`} aria-busy={on} data-action={key} onClick={() => void press(key, name, args)}>
        <Icon d={ICONS[name]} />
        {label}
        {on && <span className="pg-dots" aria-hidden="true" />}
      </button>
    );
  };

  return (
    <div className="pg-strip" role="group" aria-label="Playground controls">
      <div className="pg-buttons">
        {button("place", "New order", "place")}
        {button("nextMove", "Next move", "nextMove")}
        {button("skipWait", "Skip a wait", "skipWait")}
        {button("clearFinished", "Clear finished", "clearFinished")}
        {button("startAgain", "Start again", "startAgain")}
        <button
          type="button"
          className={`pg-button pg-moving${moving ? " on" : ""}`}
          aria-pressed={moving}
          data-action="keepMoving"
          onClick={() => {
            if (moving) setSaid("Stopped moving.");
            setMoving(!moving);
          }}
        >
          <span className="pg-light" aria-hidden="true" />
          Keep it moving
          {moving && <span className="pg-on" aria-hidden="true">· on</span>}
        </button>
        {order && (
          <span className="pg-order">
            {button("remove", "Remove this order", "remove", { orderId: order })}
            {button("skipIts", "Skip its wait", "skipWait", { orderId: order })}
          </span>
        )}
      </div>
      {/* Read out as it changes, except while the shop moves on its own: a sentence every few seconds would talk over the page. */}
      <p className="pg-said" role={moving ? undefined : "status"} aria-live={moving ? "off" : "polite"}>
        {said}
      </p>
    </div>
  );
}
