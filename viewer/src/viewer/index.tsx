// The viewer: one component, given a Convex client and the app's functions
// that wrap `machines.viewer(...)`. It knows nothing about any one app:
// every name, relation, count, row and next move on the page comes from
// those functions, so it shows what the backend runs.
//
//   <MachinesViewer client={client} functions={{ overview, counts, rows, row, send, create }} />
//
// Three pages, by the URL's hash, so each can be linked to:
//   #/                      the entity types, each with its machines and a count on every state
//   #/t/<table>?s=<m>.<k>   one type: its machines large, and the rows in a state
//   #/r/<table>/<id>        one row: its token, its doors, its history, its parent and children
import { ConvexProvider, useMutation, useQuery } from "convex/react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Countdown, Info, Spinner, useNow } from "./bits";
import { Diagram, FieldInput, Legend, PayloadForm, type RowOnDiagram } from "./Diagram";
import { Icon } from "./icons";
import { Mini } from "./Mini";
import type { Counts, CreateResult, Field, HistoryEntry, Manifest, Overview, RowSummary, RowView, Rows, SendResult, TableInfo, ViewerConfig, ViewerFunctions, ViewerProps } from "./types";
import { ago, byOf, fullTime, human, labelOf, shortId, typeName } from "./words";
import "./style.css";

export type { ViewerConfig, ViewerFunctions, ViewerProps } from "./types";

type Route = { page: "home" } | { page: "type"; table: string; state?: { machine: string; kind: string } } | { page: "row"; table: string; id: string };
const link = {
  home: "#/",
  type: (table: string, state?: { machine: string; kind: string }) => `#/t/${encodeURIComponent(table)}${state ? `?s=${encodeURIComponent(`${state.machine}.${state.kind}`)}` : ""}`,
  row: (table: string, id: string) => `#/r/${encodeURIComponent(table)}/${encodeURIComponent(id)}`,
};
function parse(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#\/?/, "").split("?");
  const parts = path.split("/").map(decodeURIComponent);
  if (parts[0] === "r" && parts[1] && parts[2]) return { page: "row", table: parts[1], id: parts[2] };
  if (parts[0] === "t" && parts[1]) {
    const picked = new URLSearchParams(query).get("s");
    const dot = picked?.indexOf(".") ?? -1;
    return { page: "type", table: parts[1], state: picked && dot > 0 ? { machine: picked.slice(0, dot), kind: picked.slice(dot + 1) } : undefined };
  }
  return { page: "home" };
}
function useRoute() {
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const changed = () => setHash(window.location.hash);
    window.addEventListener("hashchange", changed);
    return () => window.removeEventListener("hashchange", changed);
  }, []);
  return useMemo(() => parse(hash), [hash]);
}

type Ctx = { overview: Overview; functions: ViewerFunctions; config?: ViewerConfig; canSend: boolean };

export function MachinesViewer({ client, functions, config }: ViewerProps) {
  return (
    <ConvexProvider client={client}>
      <div className="mv">
        <Pages functions={functions} config={config} />
      </div>
    </ConvexProvider>
  );
}

function Pages({ functions, config }: Omit<ViewerProps, "client">) {
  const overview = useQuery(functions.overview, {}) as Overview | null | undefined;
  const route = useRoute();
  if (overview === undefined) return <Waiting />;
  if (overview === null)
    return (
      <div className="mv-empty">
        <Icon name="lock" size={20} />
        <p>The viewer is off for this deployment.</p>
        <Info side="right">
          <p>The app's viewer functions answered nothing: its own check said no. In the example that's the deployment's environment:</p>
          <code>npx convex env set MACHINES_VIEWER 1</code>
        </Info>
      </div>
    );
  // Sending needs both: the backend says this caller may, and the page was given the functions.
  const ctx: Ctx = { overview, functions, config, canSend: overview.send && !!functions.send };
  if (route.page === "type" && overview.tables.some((table) => table.table === route.table)) return <TypePage ctx={ctx} table={route.table} picked={route.state} />;
  if (route.page === "row" && overview.tables.some((table) => table.table === route.table)) return <RowPage ctx={ctx} table={route.table} id={route.id} />;
  return <Home ctx={ctx} />;
}

/** A machine's rules alone, with no backend: for a catalog's manifests saved as JSON, or a quick look. */
export function MachineRules({ manifests }: { manifests: Manifest[] }) {
  return (
    <div className="mv">
      <div className="mv-page">
        {manifests.map((manifest) => (
          <section className="mv-panel" key={manifest.name}>
            <header className="mv-panel-head">
              <h2>{human(manifest.name)}</h2>
              <Legend />
            </header>
            <Diagram manifest={manifest} all={manifests} />
          </section>
        ))}
      </div>
    </div>
  );
}

const Waiting = () => (
  <div className="mv-empty">
    <Spinner size={18} />
  </div>
);

function Bar({ crumbs, children }: { crumbs: { label: string; href?: string }[]; children?: ReactNode }) {
  return (
    <nav className="mv-bar">
      <a className="mv-iconbtn" href={link.home} aria-label="All entities">
        <Icon name="home" size={15} />
      </a>
      {crumbs.map((crumb, index) => (
        <span className="mv-crumb" key={index}>
          <Icon name="chevron" size={11} />
          {crumb.href ? <a href={crumb.href}>{crumb.label}</a> : <b>{crumb.label}</b>}
        </span>
      ))}
      <span className="mv-bar-space" />
      {children}
    </nav>
  );
}

// ------------------------------------------------------------------- Home

function Home({ ctx }: { ctx: Ctx }) {
  const { overview, config } = ctx;
  const order = (a: TableInfo, b: TableInfo) => (config?.tables?.[a.table]?.order ?? 0) - (config?.tables?.[b.table]?.order ?? 0);
  const known = new Set(overview.tables.map((table) => table.table));
  // A type sits under its parent, if its parent is one of the types. The rest are the top level.
  const roots = overview.tables.filter((table) => !table.parent || !known.has(table.parent.table)).sort(order);
  const system = roots.filter((table) => config?.tables?.[table.table]?.system);
  const entities = roots.filter((table) => !config?.tables?.[table.table]?.system);
  return (
    <>
      <Bar crumbs={[]}>
        <Info>
          <ul className="mv-legend">
            <li>Every table that holds a state machine, with the tables that belong to it beneath.</li>
            <li>Each dot is a state, laid out along the machine's happy path. The number is how many rows are in it now.</li>
            <li>Read from the rules the backend runs, live.</li>
          </ul>
        </Info>
      </Bar>
      <div className="mv-page home">
        {[system, entities].map(
          (group, index) =>
            group.length > 0 && (
              <div className={`mv-types ${index === 0 ? "system" : ""}`} key={index}>
                {group.map((table) => (
                  <TypeCard key={table.table} ctx={ctx} table={table} />
                ))}
              </div>
            ),
        )}
      </div>
    </>
  );
}

function TypeCard({ ctx, table, nested }: { ctx: Ctx; table: TableInfo; nested?: boolean }) {
  const children = ctx.overview.tables.filter((other) => other.parent?.table === table.table);
  return (
    <section className={nested ? "mv-type nested" : "mv-panel mv-type"}>
      <a className="mv-type-head" href={link.type(table.table)}>
        <h2>{typeName(table.table, ctx.config)}</h2>
        <Total ctx={ctx} table={table} />
        <Icon name="chevron" size={12} className="mv-type-go" />
      </a>
      {table.machines.map((name) => (
        <Thumb key={name} ctx={ctx} table={table} machine={name} />
      ))}
      {children.map((child) => (
        <TypeCard key={child.table} ctx={ctx} table={child} nested />
      ))}
    </section>
  );
}

const total = (counts: Counts) => Object.values(counts.counts).reduce((sum, count) => sum + count, 0);
function Total({ ctx, table }: { ctx: Ctx; table: TableInfo }) {
  const counts = useQuery(ctx.functions.counts, { machine: table.machines[0] }) as Counts | null | undefined;
  return <span className="mv-total">{counts ? `${total(counts)}${counts.capped ? "+" : ""}` : ""}</span>;
}

function Thumb({ ctx, table, machine }: { ctx: Ctx; table: TableInfo; machine: string }) {
  const manifest = ctx.overview.machines.find((item) => item.name === machine)!;
  const counts = useQuery(ctx.functions.counts, { machine }) as Counts | null | undefined;
  return (
    <div className="mv-thumb">
      {table.machines.length > 1 && <h3>{human(machine)}</h3>}
      <Mini manifest={manifest} counts={counts} names hrefOf={(kind) => link.type(table.table, { machine, kind })} />
    </div>
  );
}

// -------------------------------------------------------------- One type

function crumbsTo(ctx: Ctx, table: string): { label: string; href?: string }[] {
  const info = ctx.overview.tables.find((item) => item.table === table);
  const above = info?.parent && ctx.overview.tables.some((item) => item.table === info.parent!.table) ? crumbsTo(ctx, info.parent.table) : [];
  return [...above, { label: typeName(table, ctx.config), href: link.type(table) }];
}

function TypePage({ ctx, table, picked }: { ctx: Ctx; table: string; picked?: { machine: string; kind: string } }) {
  const info = ctx.overview.tables.find((item) => item.table === table)!;
  const children = ctx.overview.tables.filter((other) => other.parent?.table === table);
  const crumbs = crumbsTo(ctx, table);
  crumbs[crumbs.length - 1] = { label: crumbs[crumbs.length - 1].label };
  return (
    <>
      <Bar crumbs={crumbs}>
        {children.map((child) => (
          <a className="mv-chip go" key={child.table} href={link.type(child.table)}>
            {typeName(child.table, ctx.config)}
            <Icon name="chevron" size={11} />
          </a>
        ))}
        {ctx.canSend && <NewRow ctx={ctx} table={info} />}
        <Legend />
      </Bar>
      <div className="mv-page split">
        <div className="mv-main">
          {info.machines.map((name) => (
            <TypeMachine key={name} ctx={ctx} table={info} machine={name} picked={picked?.machine === name ? picked.kind : null} />
          ))}
        </div>
        <RowList ctx={ctx} table={info} picked={picked} />
      </div>
    </>
  );
}

function TypeMachine({ ctx, table, machine, picked }: { ctx: Ctx; table: TableInfo; machine: string; picked: string | null }) {
  const manifest = ctx.overview.machines.find((item) => item.name === machine)!;
  const counts = useQuery(ctx.functions.counts, { machine }) as Counts | null | undefined;
  return (
    <section className="mv-panel">
      {table.machines.length > 1 && (
        <header className="mv-panel-head">
          <h2>{human(machine)}</h2>
        </header>
      )}
      <Diagram
        manifest={manifest}
        all={ctx.overview.machines}
        details={ctx.overview.details[machine]}
        counts={counts}
        selected={picked}
        // Picking the picked state again lets it go.
        onSelect={(kind) => (window.location.hash = link.type(table.table, picked === kind ? undefined : { machine, kind }))}
      />
    </section>
  );
}

/** The rows in the picked state, or with none picked the type's newest rows. */
function RowList({ ctx, table, picked }: { ctx: Ctx; table: TableInfo; picked?: { machine: string; kind: string } }) {
  const [limit, setLimit] = useState(25);
  const key = `${table.table}:${picked?.machine}:${picked?.kind}`;
  useEffect(() => setLimit(25), [key]);
  const found = useQuery(ctx.functions.rows, { table: table.table, ...(picked ?? {}), limit }) as Rows | null | undefined;
  // While the next page loads, the last one stays.
  const [last, setLast] = useState<{ key: string; rows: Rows } | null>(null);
  useEffect(() => {
    if (found) setLast({ key, rows: found });
  }, [found, key]);
  const rows = found ?? (last?.key === key ? last.rows : undefined);
  const machine = picked?.machine ?? table.machines[0];
  const manifest = ctx.overview.machines.find((item) => item.name === machine);
  return (
    <aside className="mv-side">
      <header className="mv-side-head">
        <h2>{picked ? human(picked.kind) : typeName(table.table, ctx.config)}</h2>
        {picked && (
          <a className="mv-iconbtn" href={link.type(table.table)} aria-label="Show every state">
            <Icon name="cross" size={13} />
          </a>
        )}
      </header>
      {!rows ? (
        <div className="mv-side-wait">
          <Spinner />
        </div>
      ) : (
        <ul className="mv-rows">
          {rows.rows.map((row) => {
            const state = row.states[machine];
            return (
              <li key={row.id}>
                <a href={link.row(row.table, row.id)}>
                  <span className="mv-row-name">{labelOf(row, ctx.config)}</span>
                  {!picked && state && <span className="mv-row-state">{human(state.kind)}</span>}
                  {state?.timers.map((timer) => (
                    <Countdown key={timer.event} timer={timer} total={manifest?.states.find((item) => item.kind === state.kind)?.timers.find((item) => item.event === timer.event)?.after} since={state.since} />
                  ))}
                  <Since at={state?.since ?? row.createdAt} />
                </a>
              </li>
            );
          })}
          {rows.rows.length === 0 && <li className="mv-none">None</li>}
        </ul>
      )}
      {rows?.more && (
        <button className="mv-iconbtn wide" disabled={!found} onClick={() => setLimit(limit + 50)} aria-label="Show more">
          {found ? <Icon name="rows" size={14} /> : <Spinner />}
        </button>
      )}
      {rows?.capped && (
        <p className="mv-note">
          Stopped scanning.
          <Info>
            <p>
              This table has no index that begins with <code>{manifest?.field}.kind</code>, so the rows in a state are found by reading the newest rows, up to a limit. Add one to the schema to list and count by state directly.
            </p>
          </Info>
        </p>
      )}
    </aside>
  );
}

const Since = ({ at }: { at: number }) => (
  <time className="mv-since" title={fullTime(at)}>
    {ago(at, useNow())}
  </time>
);

/** "Try it" only: a new row, born by one of its start events that a person or the server sends. */
function NewRow({ ctx, table }: { ctx: Ctx; table: TableInfo }) {
  const [open, setOpen] = useState(false);
  const manifest = ctx.overview.machines.find((item) => item.name === table.machines[0])!;
  const starts = [...new Set(manifest.transitions.filter((item) => item.from === "start").map((item) => item.event))].filter((event) => {
    const from = manifest.events.find((item) => item.type === event)?.from;
    return from === "server" || (from !== undefined && from in manifest.callers);
  });
  if (!ctx.functions.create || !starts.length) return null;
  return (
    <span className="mv-info">
      {/* The form closes on a press outside it. This press is the button's own, so it stops here. */}
      <button className={`mv-iconbtn ${open ? "on" : ""}`} aria-label={`New ${human(manifest.name).toLowerCase()}`} onPointerDown={(event) => event.stopPropagation()} onClick={() => setOpen(!open)}>
        <Icon name="plus" size={15} />
      </button>
      {open && <NewRowForm ctx={ctx} table={table} manifest={manifest} starts={starts} onClose={() => setOpen(false)} />}
    </span>
  );
}

function NewRowForm({ ctx, table, manifest, starts, onClose }: { ctx: Ctx; table: TableInfo; manifest: Manifest; starts: string[]; onClose: () => void }) {
  const create = useMutation(ctx.functions.create!);
  const [event, setEvent] = useState(starts[0]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const payload = ctx.overview.details[manifest.name]?.payloads[event] ?? [];
  const cast = (field: Field, text: string): unknown => (field.type === "number" ? Number(text) : field.type === "boolean" ? text === "true" : field.type === "json" ? JSON.parse(text) : text);
  async function send(sent: Record<string, unknown>) {
    setBusy(true);
    setProblem(null);
    try {
      const fields = Object.fromEntries(table.fields.filter((field) => (values[field.name] ?? "") !== "" || field.type === "boolean").map((field) => [field.name, cast(field, values[field.name] ?? "")]));
      const result = (await create({ machine: manifest.name, fields, event: { type: event, ...sent } })) as CreateResult;
      if (result.status === "done") {
        window.location.hash = link.row(table.table, result.id);
        onClose();
      } else setProblem(result.reasons.join(" "));
    } catch (error) {
      const data = (error as { data?: { message?: string } }).data;
      setProblem(data?.message ?? (error instanceof Error ? error.message.split("\n")[0] : String(error)));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="mv-newrow">
      <PayloadForm fields={payload} busy={busy} onSend={(sent) => void send(sent)} onClose={onClose}>
        {starts.length > 1 && <FieldInput field={{ name: "event", type: "choice", optional: false }} value={event} onChange={(value) => value && setEvent(value)} options={starts.map((start) => ({ value: start, label: human(start) }))} />}
        {table.fields.map((field, index) => (field.type === "id" && field.table ? <RowPicker key={field.name} ctx={ctx} field={field} value={values[field.name] ?? ""} onChange={(value) => setValues({ ...values, [field.name]: value })} /> : <FieldInput key={field.name} field={field} value={values[field.name] ?? ""} focus={index === 0} onChange={(value) => setValues({ ...values, [field.name]: value })} />))}
        {problem && (
          <p className="mv-form-problem">
            <Icon name="lock" size={13} />
            {problem}
          </p>
        )}
      </PayloadForm>
    </div>
  );
}

// A field that names another table's row: picked from that table's rows.
function RowPicker({ ctx, field, value, onChange }: { ctx: Ctx; field: Field; value: string; onChange: (value: string) => void }) {
  const found = useQuery(ctx.functions.rows, { table: field.table!, limit: 100 }) as Rows | null | undefined;
  return <FieldInput field={field} value={value} onChange={onChange} options={(found?.rows ?? []).map((row) => ({ value: row.id, label: labelOf(row, ctx.config) }))} />;
}

// ---------------------------------------------------------------- One row

function RowPage({ ctx, table, id }: { ctx: Ctx; table: string; id: string }) {
  const found = useQuery(ctx.functions.row, { table, id }) as RowView | null | undefined;
  // The row stays on the page while a send is in flight and the query re-runs.
  const [kept, setKept] = useState<{ id: string; row: RowView } | null>(null);
  useEffect(() => {
    if (found) setKept({ id, row: found });
  }, [found, id]);
  const row = found ?? (found === undefined && kept?.id === id ? kept.row : found);
  // A hook can't be skipped, so with no `send` this holds a reference it never calls: `canSend` is false.
  const send = useMutation((ctx.functions.send ?? ctx.functions.overview) as NonNullable<ViewerFunctions["send"]>);
  const info = ctx.overview.tables.find((item) => item.table === table)!;
  const crumbs = crumbsTo(ctx, table);
  if (row === undefined) return (<><Bar crumbs={crumbs} /><Waiting /></>); // prettier-ignore
  if (row === null)
    return (
      <>
        <Bar crumbs={crumbs} />
        <div className="mv-empty">
          <p>That row is gone.</p>
        </div>
      </>
    );
  // The rows this page knows by name: itself, its parent and its children.
  const known = new Map<string, RowSummary>([[row.summary.id, row.summary], ...(row.parent ? [[row.parent.id, row.parent] as const] : []), ...row.children.flatMap((child) => child.rows.map((each) => [each.id, each] as const))]);
  const ref: RowOnDiagram["ref"] = (refTable, refId) => {
    const hit = known.get(refId);
    const at = hit?.table ?? refTable;
    return { label: hit ? labelOf(hit, ctx.config) : shortId(refId), href: at && ctx.overview.tables.some((item) => item.table === at) ? link.row(at, refId) : undefined };
  };
  const tableOf = (machine: string) => ctx.overview.machines.find((item) => item.name === machine)?.table;
  if (row.parent) crumbs.splice(crumbs.length - 1, 0, { label: labelOf(row.parent, ctx.config), href: link.row(row.parent.table, row.parent.id) });
  const own = Object.entries(row.summary.fields);
  return (
    <>
      <Bar crumbs={[...crumbs, { label: labelOf(row.summary, ctx.config) }]}>
        <Legend row send={ctx.canSend} />
      </Bar>
      <div className="mv-page split">
        <div className="mv-main">
          {row.machines.map((each) => {
            const manifest = ctx.overview.machines.find((item) => item.name === each.machine)!;
            return (
              <section className="mv-panel" key={each.machine}>
                {row.machines.length > 1 && (
                  <header className="mv-panel-head">
                    <h2>{human(each.machine)}</h2>
                  </header>
                )}
                {each.survey ? (
                  <Diagram
                    manifest={manifest}
                    all={ctx.overview.machines}
                    details={ctx.overview.details[each.machine]}
                    row={{
                      survey: each.survey,
                      history: each.history,
                      since: row.summary.states[each.machine]?.since,
                      ref,
                      tableOf,
                      send: ctx.canSend ? async (event) => (await send({ machine: each.machine, id, event })) as SendResult : undefined,
                    }}
                  />
                ) : (
                  <p className="mv-problem">
                    <Icon name="lock" size={14} />
                    {each.problem}
                  </p>
                )}
              </section>
            );
          })}
          {row.children.map((child) => (
            <section className="mv-panel mv-children" key={child.table}>
              <header className="mv-panel-head">
                <h2>{typeName(child.table, ctx.config)}</h2>
                <span className="mv-total">{`${child.rows.length}${child.more ? "+" : ""}`}</span>
              </header>
              <ul className="mv-lanes">
                {child.rows.map((each) => (
                  <ChildLane key={each.id} ctx={ctx} row={each} />
                ))}
                {child.rows.length === 0 && <li className="mv-none">None</li>}
              </ul>
            </section>
          ))}
        </div>
        <aside className="mv-side">
          {own.length > 0 && (
            <dl className="mv-fields">
              {own.map(([field, value]) => {
                const target = info.fields.find((item) => item.name === field);
                const named = target?.type === "id" && typeof value === "string" ? ref(target.table, value) : undefined;
                return (
                  <div key={field}>
                    <dt>{human(field)}</dt>
                    <dd title={typeof value === "string" ? value : undefined}>{named ? named.href ? <a href={named.href}>{named.label}</a> : named.label : String(value)}</dd>
                  </div>
                );
              })}
            </dl>
          )}
          {row.machines.map((each) => (
            <History key={each.machine} name={row.machines.length > 1 ? human(each.machine) : undefined} facts={each.history} more={each.historyMore} refOf={(machine, refId) => ref(tableOf(machine), refId)} />
          ))}
        </aside>
      </div>
    </>
  );
}

// A child row as a lane: its name, each of its machines small with its token, and the state it's in.
function ChildLane({ ctx, row }: { ctx: Ctx; row: RowSummary }) {
  return (
    <li>
      <a href={link.row(row.table, row.id)}>
        <span className="mv-row-name">{labelOf(row, ctx.config)}</span>
        {Object.entries(row.states).map(([machine, state]) => {
          const manifest = ctx.overview.machines.find((item) => item.name === machine);
          return (
            <span className="mv-lane" key={machine}>
              {manifest && <Mini manifest={manifest} token={state.kind} />}
              <span className="mv-row-state">{human(state.kind)}</span>
              {state.timers.map((timer) => (
                <Countdown key={timer.event} timer={timer} total={manifest?.states.find((item) => item.kind === state.kind)?.timers.find((item) => item.event === timer.event)?.after} since={state.since} />
              ))}
            </span>
          );
        })}
        <Since at={Object.values(row.states)[0]?.since ?? row.createdAt} />
      </a>
    </li>
  );
}

/** The row's history, newest first: who, what, where it went, when. */
function History({ name, facts, more, refOf }: { name?: string; facts: HistoryEntry[]; more: boolean; refOf: (machine: string, id: string) => { label: string; href?: string } }) {
  return (
    <section className="mv-history">
      {name && <h3>{name}</h3>}
      <ol>
        {facts.map((fact, index) => {
          const by = byOf(fact.by);
          const from = by.sender === "link" && by.id ? refOf(by.name, by.id) : undefined;
          const who = by.sender === "link" ? `${human(by.name)} ${from?.label ?? ""}` : by.sender === "operator" ? `Operator, as ${by.name}` : human(by.name);
          const quiet = fact.kind !== "step";
          return (
            <li key={`${fact.at}:${index}`} className={`${quiet ? "quiet" : ""} ${index === 0 ? "newest" : ""}`} title={fact.reasons.join(" ") || undefined}>
              <Icon name={by.sender} size={13} title={who} />
              <span className="mv-fact">
                {fact.kind === "purged" ? "Purged" : human(fact.event)}
                {fact.kind === "step" && fact.from !== fact.to && <em>{human(fact.to)}</em>}
                {fact.kind === "refused" && <Icon name="lock" size={12} title="Its state refused it" />}
                {fact.kind === "ignored" && <Icon name="link" size={12} title="A machine it told refused" />}
              </span>
              <Since at={fact.at} />
            </li>
          );
        })}
        {facts.length === 0 && <li className="mv-none">No history</li>}
      </ol>
      {more && <p className="mv-note">Older steps aren't shown.</p>}
    </section>
  );
}

