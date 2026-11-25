import { Diagram } from "@viewer/Diagram";
import { WithSettings } from "@viewer/settings";
import { useEffect, useMemo, useState } from "react";
import { advance, eventProblem, fresh, manifestFor, rulesFor, type Kind, type Preview, type Rules } from "./model";

function useNarrow() {
  const [narrow, setNarrow] = useState(() => matchMedia("(max-width: 650px)").matches);
  useEffect(() => {
    const media = matchMedia("(max-width: 650px)");
    const changed = () => setNarrow(media.matches);
    media.addEventListener("change", changed);
    return () => media.removeEventListener("change", changed);
  }, []);
  return narrow;
}

function RuleCode({ rules, chapter, name, onName, onTarget }: { rules: Rules; chapter: number; name: string; onName: (name: string) => void; onTarget: (kind: Kind) => void }) {
  if (chapter === 1) return null;
  if (chapter === 3) return (
    <div className="experiment-code">
      <span className="code-file">A guard and its effect</span>
      <pre><code>{`RETRY: {
  guard: "hasAttempts",
  effect: "nextAttempt"
}

hasAttempts: (_ctx, { state }) =>
  state.attempt < 3

nextAttempt: async (_ctx, { state }) =>
  ({ ...state, attempt: state.attempt + 1 })`}</code></pre>
    </div>
  );
  if (chapter === 4) return (
    <div className="experiment-code">
      <span className="code-file">The building state's timer</span>
      <pre><code>{`building: {
  timers: {
    TIMED_OUT: { after: ${String(rules.states.building!.after).replace(/\B(?=(\d{3})+(?!\d))/g, "_")} }
  },
  on: {
    TIMED_OUT: { to: "timedOut" },
    // SUCCEEDED and RETRY as before
  }
}`}</code></pre>
    </div>
  );
  return (
    <div className="experiment-code">
      <span className="code-file">The noApp state's rule</span>
      <pre><code>{"noApp: {\n  on: {\n    "}<input className="rule-token" aria-label="Event name" value={name} maxLength={18} spellCheck={false} autoComplete="off" autoCapitalize="characters" aria-invalid={!!eventProblem(name)} onChange={(event) => {
        const input = event.currentTarget;
        const start = input.selectionStart;
        const end = input.selectionEnd;
        onName(input.value.toUpperCase());
        requestAnimationFrame(() => { if (input.isConnected) input.setSelectionRange(start, end); });
      }} style={{ width: `${Math.max(5, name.length + 1)}ch` }} />{": {\n      to: "}<select className="rule-token" aria-label="Target state" value={rules.states.noApp!.on[rules.event].to} onChange={(event) => onTarget(event.target.value as Kind)}><option value="building">"building"</option><option value="ready">"ready"</option></select>{"\n    }\n  }\n}"}</code></pre>
      {eventProblem(name) && <p className="rule-error" role="alert">{eventProblem(name)} The diagram keeps the last valid rule.</p>}
    </div>
  );
}

export function Experiment({ chapter }: { chapter: number }) {
  const [name, setName] = useState("BUILD");
  const [event, setEvent] = useState("BUILD");
  const [target, setTarget] = useState<Kind>("building");
  const [preview, setPreview] = useState<Preview>(fresh);
  const [now, setNow] = useState(Date.now);
  const rules = useMemo(() => rulesFor(chapter, event, target), [chapter, event, target]);
  const manifest = useMemo(() => manifestFor(rules), [rules]);
  const narrow = useNarrow();
  const send = (type: string, at = Date.now()) => { setNow(at); setPreview((current) => advance(current, rules, type, at)); };

  useEffect(() => {
    const due = preview.deadline;
    if (due === undefined) return;
    const tick = () => {
      const at = Date.now();
      setNow(at);
      // Check the current deadline, so a queued tick cannot affect a reset row.
      if (at >= due) setPreview((current) => current.deadline === due ? advance(current, rules, "TIMED_OUT", at) : current);
    };
    const interval = setInterval(tick, 200);
    return () => clearInterval(interval);
  }, [preview.deadline, rules]);

  const rename = (next: string) => {
    setName(next);
    if (!eventProblem(next)) { setEvent(next); setPreview(fresh()); }
  };
  const retarget = (next: Kind) => { setTarget(next); setPreview(fresh()); };
  const result = preview.result;
  const stateText = JSON.stringify(preview.state, null, 2);
  return (
    <figure className={`experiment ${chapter === 1 ? "experiment-single" : ""}`} aria-label="Local machine preview">
      <RuleCode rules={rules} chapter={chapter} name={name} onName={rename} onTarget={retarget} />
      <div className="experiment-run">
        <WithSettings persist={false} defaults={{ theme: "dark", direction: narrow || chapter >= 3 ? "vertical" : "horizontal", detail: "detailed", arrowsIn: "off" }}>
          <div className="experiment-map" role="img" aria-label={`Current state: ${preview.state.kind}. Events: ${manifest.events.map((item) => item.type).join(", ")}`}>
            <Diagram manifest={manifest} all={[manifest]} maxGrow={1} path={["noApp", "building", "ready"]} row={{
              survey: { kind: preview.state.kind, state: preview.state, events: [], timers: preview.deadline ? [{ event: "TIMED_OUT", dueAt: preview.deadline }] : [] },
              history: preview.history, ref: (_table, id) => ({ label: id }), tableOf: () => undefined,
            }} />
          </div>
        </WithSettings>
        <div className="experiment-actions">
          <button className="reader-primary" onClick={() => send(chapter >= 3 && preview.state.kind === "building" ? "RETRY" : event)}>{chapter >= 3 && preview.state.kind === "building" ? "Retry" : `Send ${event}`}</button>
          <button onClick={() => send("SUCCEEDED")}>{chapter >= 3 ? "Finish build" : "Send SUCCEEDED"}</button>
          {chapter === 4 && <button disabled={preview.deadline === undefined} onClick={() => {
            const due = preview.deadline;
            setPreview((current) => due === undefined || current.deadline !== due ? current : advance(current, rules, "TIMED_OUT", due));
          }}>Jump to deadline</button>}
          <button onClick={() => { setPreview(fresh()); setNow(Date.now()); }}>Reset</button>
        </div>
        <div className={`experiment-result ${result?.status === "rejected" ? "is-refused" : ""}`} role="status" aria-live="polite">
          {result?.status === "rejected" ? result.reasons.join(" ") : result ? `${result.from} → ${result.to}` : "Send an event to try the rule."}
        </div>
        {chapter === 4 && preview.deadline !== undefined && <p className="experiment-clock">Time left: {Math.max(0, Math.ceil((preview.deadline - now) / 1000))} seconds</p>}
        {chapter >= 3 && <pre className="experiment-state" aria-label="Preview state"><code>{stateText}</code></pre>}
      </div>
      <figcaption>Local preview{chapter === 2 ? ". Editing a rule resets the row." : ". The Convex example is in chapter 5."}</figcaption>
    </figure>
  );
}
