import type { RowView, Rows, SendResult } from "@viewer/types";
import { ConvexProvider, useConvex, useMutation, useQuery } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { ConvexError } from "convex/values";
import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { playgroundClient } from "../backend";
import { Link } from "../router";

const projectsQuery = makeFunctionReference<"query", { table: string; limit: number }, Rows | null>("viewer:rows");
const rowQuery = makeFunctionReference<"query", { table: string; id: string }, RowView | null>("viewer:row");
const sendMutation = makeFunctionReference<"mutation", { machine: string; id: string; event: { type: string } }, SendResult>("viewer:send");
type Action = { status: "idle" } | { status: "sending"; id: string; event: string } | { status: "done"; id: string; kind: string; result: SendResult } | { status: "failed"; id: string; kind: string; message: string };

function messageOf(error: unknown) {
  if (error instanceof ConvexError && error.data && typeof error.data === "object" && "message" in error.data && typeof error.data.message === "string") return error.data.message;
  return "The event could not be sent. Try again.";
}

class ConnectionBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <p className="live-message">The live example could not load. <Link href="/playground">Open the playground</Link> to try again.</p> : this.props.children;
  }
}

function ConnectedProject() {
  const client = useConvex();
  const projects = useQuery(projectsQuery, { table: "projects", limit: 40 });
  const [selected, setSelected] = useState<string>();
  const [action, setAction] = useState<Action>({ status: "idle" });
  const sending = useRef(false);
  const picked = projects?.rows.find((row) => row.id === selected);
  const row = useQuery(rowQuery, picked ? { table: "projects", id: picked.id } : "skip");
  const send = useMutation(sendMutation);
  const candidatesKey = projects?.rows.filter((project) => ["noApp", "failed"].includes(project.states.project?.kind)).map((project) => project.id).join(",") ?? "";
  const fallbackId = projects?.rows[0]?.id;
  const selectedExists = projects?.rows.some((project) => project.id === selected) ?? false;
  useEffect(() => {
    if (!fallbackId || selectedExists) return;
    let canceled = false;
    // Choose on entry or after a reset. A state change must not switch the row.
    const candidates = candidatesKey ? candidatesKey.split(",") : [];
    void Promise.all(candidates.map((id) => client.query(rowQuery, { table: "projects", id }))).then((views) => {
      const allowed = candidates.filter((_id, index) => views[index]?.machines.some((machine) => machine.machine === "project" && machine.survey?.events.some((event) => ["BUILD", "RETRY"].includes(event.event) && event.allowed === true)));
      // Spread readers over the usable rows instead of always picking the first.
      if (!canceled) setSelected(allowed[Math.floor(Math.random() * allowed.length)] ?? candidates[0] ?? fallbackId);
    }).catch(() => { if (!canceled) setSelected(fallbackId); });
    return () => { canceled = true; };
  }, [candidatesKey, fallbackId, selectedExists, client]);
  if (projects === undefined) return <p className="live-message" role="status">Connecting to Convex…</p>;
  if (!projects?.rows.length) return <p className="live-message">The shared playground is resetting. <Link href="/playground">Open the playground</Link> in a moment.</p>;
  if (!picked) return <p className="live-message" role="status">Finding a project with an allowed event…</p>;
  const pending = action.status === "sending";
  const machine = row?.machines.find((machine) => machine.machine === "project");
  const state = machine?.survey?.state;
  const event = state?.kind === "failed" ? "RETRY" : "BUILD";
  const availability = machine?.survey?.events.find((item) => item.event === event);
  const sendBuild = async () => {
    if (sending.current) return;
    sending.current = true;
    const id = picked.id;
    const kind = state?.kind ?? "";
    setAction({ status: "sending", id, event });
    try { setAction({ status: "done", id, kind, result: await send({ machine: "project", id, event: { type: event } }) }); }
    catch (error) { setAction({ status: "failed", id, kind, message: messageOf(error) }); }
    finally { sending.current = false; }
  };
  const reply = action.status === "done" && action.id === picked.id && state?.kind === (action.result.status === "done" ? action.result.to : action.kind) ? action.result : null;
  const failed = action.status === "failed" && action.id === picked.id && action.kind === state?.kind;
  const unavailable = state && !availability ? `${state.kind} does not accept ${event}. ${state.kind === "building" ? "Wait for its version to finish or time out." : "Choose a project in noApp or failed."}` : null;
  return (
    <div className="live-project">
      <label>Project<select aria-label="Live project" value={picked.id} disabled={pending} onChange={(event) => { setSelected(event.target.value); setAction({ status: "idle" }); }}>
        {projects.rows.map((project) => <option key={project.id} value={project.id}>{String(project.fields.name ?? "Project")} · {project.states.project?.kind}</option>)}
      </select></label>
      <pre aria-label="State stored in Convex"><code>{state ? JSON.stringify(state, null, 2) : row === undefined ? "Loading the row…" : "This project's state is unavailable. Choose another project."}</code></pre>
      <button className="reader-primary" disabled={pending || !state || !availability} onClick={sendBuild}>{action.status === "sending" ? `Sending ${action.event}…` : `Send ${event} to Convex`}</button>
      <p className={`live-result ${reply?.status === "rejected" || failed || (!reply && availability?.allowed === false) ? "is-refused" : ""}`} role="status" aria-live="polite">
        {reply?.status === "rejected" ? reply.reasons.join(" ") : reply ? `${reply.from} → ${reply.to}. The row is stored in Convex.` : failed && action.status === "failed" ? action.message : unavailable ?? (availability?.allowed === false ? availability.reasons.join(" ") : state?.kind === "failed" ? "RETRY starts another build from failed." : "This is a shared deployment with made-up data.")}
      </p>
    </div>
  );
}

export function LiveProject() {
  return <div className="live-example">{playgroundClient ? <ConnectionBoundary><ConvexProvider client={playgroundClient}><ConnectedProject /></ConvexProvider></ConnectionBoundary> : <p className="live-message">The live backend is not configured for this preview. <Link href="/playground">Open the playground</Link>.</p>}</div>;
}
