// The viewer: one component, given a Convex client and the app's functions
// that wrap `machines.viewer(...)`. It knows nothing about any one app:
// every name, relation, count, row and next move on the page comes from
// those functions, so it shows what the backend runs.
//
//   <MachinesViewer client={client} functions={{ overview, counts, rows, row, send, create }} config={config} />
//
// `config` is optional (see ViewerConfig in types.ts): what a table is called, how a row is named,
// which tables are system ones, and a machine's happy path when the guess from its state names is
// wrong, as `config.machines[name].path = ["noApp", "building", "ready"]`.
//
// Three pages, by the URL's hash, so each can be linked to:
//   #/                      the entity types, each with its machines and a count on every state
//   #/t/<table>?s=<m>.<k>,<m>.<k>   one type: its machines large, and the rows in the pinned states
//   #/r/<table>/<id>        one row: its token, its doors, its history, its parent and children
//
// Inside an app's own page (`@convex-dev/state-machines/viewer`, with `viewer.css` imported once):
// - Routing is the hash, and only the hash: the app's router keeps the path and query, so the page
//   that hosts the viewer (say /admin/machines) stays that page while the viewer moves between its
//   own three. Its links are plain `#/...` anchors, which path-based routers leave alone. A host
//   that already uses the hash for something else can't host it.
// - `client` is optional: left out, it uses the ConvexProvider the app already has (and its auth).
// - It sizes to its container, not the window. Its styles are all under `.mv`, and two variables
//   fit it under an app's own header: `--mv-top` (how far down the window its sticky bar and side
//   panel stop, default 0) and `--mv-height` (the height they have, default 100vh).
// - Its theme is its own setting ("system" by default). An app with one fixed theme passes it as
//   `config.settings.theme`, so the viewer starts in it; a person's own pick still wins.
import { ConvexProvider, useMutation, useQueries, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { Countdown, Info, Spinner, useNow, useWidth } from "./bits";
import { Diagram, FieldInput, Legend, PayloadForm, type RowOnDiagram } from "./Diagram";
import { Icon } from "./icons";
import { Mini, namedWidth } from "./Mini";
import { SettingsMenu, WithSettings } from "./settings";
import { Split } from "./Split";
import type { Counts, CreateResult, Field, HistoryEntry, Manifest, Overview, RowSummary, RowView, Rows, SendResult, TableInfo, ViewerConfig, ViewerFunctions, ViewerProps } from "./types";
import { ago, brief, byOf, fullTime, human, isTime, labelOf, nameIn, num, shortId, span, typeName } from "./words";
import "./style.css";

export type { ViewerConfig, ViewerFunctions, ViewerProps } from "./types";

/** A state on a type's page: pinned on its drawing, and what its row list shows. */
type Pin = { machine: string; kind: string };
type Route = { page: "home" } | { page: "type"; table: string; pins: Pin[] } | { page: "row"; table: string; id: string };
const link = {
  home: "#/",
  // Its pinned states, any number, in the order they were pinned: `?s=postEmail.sent,postEmail.failed`.
  type: (table: string, pins: Pin | Pin[] = []) => {
    const list = Array.isArray(pins) ? pins : [pins];
    return `#/t/${encodeURIComponent(table)}${list.length ? `?s=${list.map((pin) => encodeURIComponent(`${pin.machine}.${pin.kind}`)).join(",")}` : ""}`;
  },
  row: (table: string, id: string) => `#/r/${encodeURIComponent(table)}/${encodeURIComponent(id)}`,
};
function parse(hash: string): Route {
  const [path, query = ""] = hash.replace(/^#\/?/, "").split("?");
  // A garbled link (a stray "%") is the home page, not an error that takes the app's page down with it.
  let parts: string[];
  try {
    parts = path.split("/").map(decodeURIComponent);
  } catch {
    return { page: "home" };
  }
  if (parts[0] === "r" && parts[1] && parts[2]) return { page: "row", table: parts[1], id: parts[2] };
  if (parts[0] === "t" && parts[1]) {
    // One `s` of comma-separated states, or several `s`s; an old link's single `?s=` is one of these.
    const pins = new URLSearchParams(query)
      .getAll("s")
      .flatMap((each) => each.split(","))
      .flatMap((each) => {
        const dot = each.indexOf(".");
        return dot > 0 ? [{ machine: each.slice(0, dot), kind: each.slice(dot + 1) }] : [];
      });
    return { page: "type", table: parts[1], pins: pins.filter((pin, index) => pins.findIndex((other) => other.machine === pin.machine && other.kind === pin.kind) === index) };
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

export function MachinesViewer({ client, functions: given, config }: ViewerProps) {
  const functions = useStable(given);
  const pages = (
    <WithSettings defaults={config?.settings}>
      <Pages functions={functions} config={config} />
    </WithSettings>
  );
  // Without a client, the app's own provider (and its signed-in auth) answers the queries.
  return client ? <ConvexProvider client={client}>{pages}</ConvexProvider> : pages;
}

/**
 * The functions, as the same objects from render to render. An app's generated `api` is a proxy that
 * makes a new reference on every property access (`api.viewer.rows !== api.viewer.rows`), and the
 * pages key `useQueries` and memos on them, so without this they'd subscribe again on every render,
 * forever. Pinned by name: a new set of functions is only a change when one names another function.
 */
function useStable(functions: ViewerFunctions): ViewerFunctions {
  const { overview, counts, rows, row, send, create } = functions;
  const key = [overview, counts, rows, row, send, create].map((ref) => (ref ? getFunctionName(ref) : "")).join("|");
  // Keyed on the names alone, on purpose: the references themselves change every render.
  return useMemo(() => ({ overview, counts, rows, row, send, create }), [key]);
}

function Pages({ functions, config }: Omit<ViewerProps, "client">) {
  const overview = useQuery(functions.overview, {}) as Overview | null | undefined;
  const route = useRoute();
  if (overview === undefined) return <Waiting />;
  if (overview === null)
    return (
      <div className="mv-empty">
        <Icon name="lock" size={20} />
        <p>The viewer is off for this deployment, or for you.</p>
        <Info side="right">
          <p>The app's viewer functions answered nothing: its own check said no. In the example that's the deployment's environment:</p>
          <code>npx convex env set MACHINES_VIEWER 1</code>
        </Info>
      </div>
    );
  // Sending needs both: the backend says this caller may, and the page was given the functions.
  const ctx: Ctx = { overview, functions, config, canSend: overview.send && !!functions.send };
  if (route.page === "type" && overview.tables.some((table) => table.table === route.table)) {
    // A stale link (a machine or state that's since been renamed) drops that state, not a query that throws.
    const known = route.pins.filter((pin) => overview.machines.some((m) => m.name === pin.machine && m.table === route.table && m.states.some((state) => state.kind === pin.kind)));
    return <TypePage ctx={ctx} table={route.table} pins={known} />;
  }
  if (route.page === "row" && overview.tables.some((table) => table.table === route.table)) return <RowPage ctx={ctx} table={route.table} id={route.id} />;
  return <Home ctx={ctx} />;
}

const pathOf = (config: ViewerConfig | undefined, machine: string) => config?.machines?.[machine]?.path;

type Ref = { table: string; id: string };
const infoOf = (ctx: Ctx, table: string) => ctx.overview.tables.find((item) => item.table === table);
/** Tables the viewer may list: the machines', and the ones their ID fields name, on a row or in a state's data. */
const listable = (ctx: Ctx, table: string) =>
  !table.startsWith("_") &&
  (!!infoOf(ctx, table) ||
  ctx.overview.tables.some((item) => item.fields.some((field) => field.type === "id" && field.table === table)) ||
  Object.values(ctx.overview.details).some((detail) => Object.values(detail.ids).some((fields) => Object.values(fields).includes(table))));

/**
 * The rows that other rows name by ID, so they can be shown by name: each table's newest rows in one
 * query. `deep` (one row's page): any still missing from a machine's table are then read one by one.
 */
function useRows(ctx: Ctx, refs: Ref[], deep = false) {
  const tables = [...new Set(refs.map((ref) => ref.table))].filter((table) => listable(ctx, table)).sort();
  // useQueries wants the same object while the queries are the same, or it subscribes again every render.
  const listKey = tables.join("|");
  const lists = useQueries(useMemo(() => Object.fromEntries(tables.map((table) => [table, { query: ctx.functions.rows, args: { table, limit: 200 } }])), [listKey, ctx.functions.rows])); // eslint-disable-line react-hooks/exhaustive-deps
  const found = new Map<string, RowSummary>();
  for (const table of tables) {
    const list = lists[table] as Rows | null | undefined | Error;
    if (list && !(list instanceof Error)) for (const each of list.rows) found.set(each.id, each);
  }
  const missing = deep ? [...new Map(refs.filter((ref) => !found.has(ref.id) && infoOf(ctx, ref.table) && lists[ref.table] !== undefined).map((ref) => [ref.id, ref])).values()].slice(0, 20) : [];
  const oneKey = missing.map((ref) => `${ref.table}:${ref.id}`).join("|");
  const ones = useQueries(useMemo(() => Object.fromEntries(missing.map((ref) => [ref.id, { query: ctx.functions.row, args: ref }])), [oneKey, ctx.functions.row])); // eslint-disable-line react-hooks/exhaustive-deps
  for (const ref of missing) {
    const one = ones[ref.id] as RowView | null | undefined | Error;
    if (one && !(one instanceof Error)) found.set(ref.id, one.summary);
  }
  return found;
}

/** The rows a row with no name of its own may borrow one from: the rows its ID fields name, but not its parent (its siblings share that). */
function borrowsFrom(ctx: Ctx, row: RowSummary): Ref[] {
  if (ctx.config?.tables?.[row.table]?.label || nameIn(row.fields)) return [];
  const info = infoOf(ctx, row.table);
  return (info?.fields ?? []).flatMap((field) => {
    const id = row.fields[field.name];
    return field.type === "id" && field.table && field.name !== info?.parent?.field && typeof id === "string" ? [{ table: field.table, id }] : [];
  });
}

/**
 * Names rows as generically as it can: a name-like field of its own; else one in its state's data (a page
 * that has it passes it); else the name of a row it names by ID (an approval's member); its ID last.
 */
function namer(ctx: Ctx, found: Map<string, RowSummary>) {
  return (row: RowSummary, state?: Record<string, unknown>) =>
    labelOf(row, ctx.config, () => {
      const own = state && nameIn(Object.fromEntries(Object.entries(state).filter(([field]) => field !== "kind")));
      if (own) return own;
      // A list has no state data, but the backend sends a name it found there.
      const listed = Object.values(row.states).find((each) => each.name)?.name;
      if (listed) return listed;
      for (const ref of borrowsFrom(ctx, row)) {
        const hit = found.get(ref.id);
        const name = hit && labelOf(hit, ctx.config);
        if (name && name !== shortId(hit.id)) return name;
      }
      return undefined;
    });
}

/** A machine's rules alone, with no backend: for a catalog's manifests saved as JSON, or a quick look. */
export function MachineRules({ manifests, config }: { manifests: Manifest[]; config?: ViewerConfig }) {
  return (
    <WithSettings defaults={config?.settings}>
      <div className="mv-page">
        {manifests.map((manifest) => (
          <section className="mv-panel" key={manifest.name}>
            <header className="mv-panel-head">
              <h2>{human(manifest.name)}</h2>
              <Legend />
              <SettingsMenu />
            </header>
            <About text={manifest.description} />
            <Diagram manifest={manifest} all={manifests} path={pathOf(config, manifest.name)} />
          </section>
        ))}
      </div>
    </WithSettings>
  );
}

/** What a machine is for, in the rules' own words: quiet, under its name, wrapped and never cut. Nothing if it has none. */
const About = ({ text }: { text?: string }) => (text?.trim() ? <p className="mv-about">{text.trim()}</p> : null);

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
      <SettingsMenu />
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
            <li>A card for every table that holds a state machine. The tables that belong to it are listed at its foot.</li>
            <li>Each dot is a state, laid out along the machine's happy path. The number is how many rows are in it now.</li>
            <li>Read from the rules the backend runs, live.</li>
          </ul>
        </Info>
      </Bar>
      <div className="mv-page home">
        {[system, entities].map(
          (group, index) =>
            group.length > 0 && (
              <Tiles key={index} ctx={ctx} tables={group} system={index === 0} />
            ),
        )}
      </div>
    </>
  );
}

/** A card's narrowest, the gap between cards, its padding, and how small its drawing may be drawn to fit: see `.mv-tiles`. */
const CARD = { min: 460, gap: 16, pad: 36, shrink: 0.85 };

/** The cards, as many across as fit; each told how wide a column is, so it can take two or three if its drawing needs them. */
function Tiles({ ctx, tables, system }: { ctx: Ctx; tables: TableInfo[]; system: boolean }) {
  const [grid, width] = useWidth<HTMLDivElement>();
  const cols = Math.max(1, Math.floor((width + CARD.gap) / (CARD.min + CARD.gap)));
  const column = width ? (width - (cols - 1) * CARD.gap) / cols : CARD.min;
  return (
    <div ref={grid} className={`mv-tiles ${system ? "system" : ""}`}>
      {tables.map((table) => (
        <TypeCard key={table.table} ctx={ctx} table={table} column={column} cols={cols} />
      ))}
    </div>
  );
}

/**
 * A table's card (Mike picked a card grid, 24 Nov): its name and rows, what it's for in two lines, a small drawing
 * per machine with live counts, the tables that belong to it as links at its foot, and its newest row. A card whose
 * drawing is wider than one column spans two or three.
 */
function TypeCard({ ctx, table, column, cols }: { ctx: Ctx; table: TableInfo; column: number; cols: number }) {
  const children = ctx.overview.tables.filter((other) => other.parent?.table === table.table);
  const manifests = table.machines.map((name) => ctx.overview.machines.find((item) => item.name === name)!);
  // One machine: what it's for goes under the table's name. Several: under each machine's own.
  const only = manifests.length === 1 ? manifests[0] : undefined;
  const widest = Math.max(...manifests.map((manifest) => namedWidth(manifest, pathOf(ctx.config, manifest.name))));
  const room = (n: number) => (n * column + (n - 1) * CARD.gap - CARD.pad) / CARD.shrink;
  const across = Math.min(cols, widest > room(2) ? 3 : widest > room(1) ? 2 : 1);
  return (
    <section className="mv-panel mv-tile" style={across > 1 ? { gridColumn: `span ${across}` } : undefined}>
      <a className="mv-type-head" href={link.type(table.table)}>
        <h2>{typeName(table.table, ctx.config)}</h2>
        <Total ctx={ctx} table={table} />
        <Icon name="chevron" size={12} className="mv-type-go" />
      </a>
      {only?.description?.trim() && (
        <p className="mv-about" title={only.description.trim()}>
          {only.description.trim()}
        </p>
      )}
      {table.machines.map((name) => (
        <Thumb key={name} ctx={ctx} table={table} machine={name} />
      ))}
      {children.length > 0 && (
        <div className="mv-tile-kids">
          {children.map((child) => (
            <a key={child.table} className="mv-tile-kid" href={link.type(child.table)}>
              <span>
                <Icon name="chevron" size={10} className="mv-tile-kid-mark" />
                {typeName(child.table, ctx.config)}
              </span>
              <Total ctx={ctx} table={child} />
            </a>
          ))}
        </div>
      )}
      <Newest ctx={ctx} table={table.table} />
    </section>
  );
}

/** When the table's newest row was made, at the card's foot: whether anything's been happening. */
function Newest({ ctx, table }: { ctx: Ctx; table: string }) {
  const rows = useQuery(ctx.functions.rows, { table, limit: 1 }) as Rows | null | undefined;
  const now = useNow();
  if (!rows) return <div className="mv-tile-foot" />;
  const at = rows.rows[0]?.createdAt;
  return (
    <div className="mv-tile-foot" title={at ? fullTime(at) : undefined}>
      {at ? `Newest row ${ago(at, now)}${ago(at, now) === "now" ? "" : " ago"}` : "No rows yet"}
    </div>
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
      {table.machines.length > 1 && manifest.description?.trim() && (
        <p className="mv-about" title={manifest.description.trim()}>
          {manifest.description.trim()}
        </p>
      )}
      <Mini manifest={manifest} path={pathOf(ctx.config, machine)} counts={counts} names hrefOf={(kind) => link.type(table.table, { machine, kind })} />
    </div>
  );
}

// -------------------------------------------------------------- One type

// `seen` stops a loop of parents from an older backend, which didn't cut them.
function crumbsTo(ctx: Ctx, table: string, seen: string[] = []): { label: string; href?: string }[] {
  const info = ctx.overview.tables.find((item) => item.table === table);
  const up = info?.parent?.table;
  const above = up && !seen.includes(up) && up !== table && ctx.overview.tables.some((item) => item.table === up) ? crumbsTo(ctx, up, [...seen, table]) : [];
  return [...above, { label: typeName(table, ctx.config), href: link.type(table) }];
}

function TypePage({ ctx, table, pins }: { ctx: Ctx; table: string; pins: Pin[] }) {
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
      <Split
        main={info.machines.map((name) => (
          <TypeMachine key={name} ctx={ctx} table={info} machine={name} pins={pins} />
        ))}
        side={<RowList ctx={ctx} table={info} pins={pins} />}
      />
    </>
  );
}

function TypeMachine({ ctx, table, machine, pins }: { ctx: Ctx; table: TableInfo; machine: string; pins: Pin[] }) {
  const manifest = ctx.overview.machines.find((item) => item.name === machine)!;
  const counts = useQuery(ctx.functions.counts, { machine }) as Counts | null | undefined;
  return (
    <section className="mv-panel">
      {table.machines.length > 1 && (
        <header className="mv-panel-head">
          <h2>{human(machine)}</h2>
        </header>
      )}
      <About text={manifest.description} />
      <Diagram
        manifest={manifest}
        all={ctx.overview.machines}
        details={ctx.overview.details[machine]}
        path={pathOf(ctx.config, machine)}
        counts={counts}
        pinned={pins.filter((pin) => pin.machine === machine).map((pin) => pin.kind)}
        // This machine's pins, beside any another machine on the type has.
        onPin={(kinds) => (window.location.hash = link.type(table.table, [...pins.filter((pin) => pin.machine !== machine), ...kinds.map((kind) => ({ machine, kind }))]))}
      />
    </section>
  );
}

/**
 * The rows in the pinned states, or with none pinned the type's newest rows. Several pinned: one `rows` query
 * per state, merged newest first, so the backend's query stays the one-state one it is (and an app's older
 * backend still answers).
 */
function RowList({ ctx, table, pins }: { ctx: Ctx; table: TableInfo; pins: Pin[] }) {
  const [limit, setLimit] = useState(25);
  const key = `${table.table}:${pins.map((pin) => `${pin.machine}.${pin.kind}`).join(",")}`;
  useEffect(() => setLimit(25), [key]);
  const asks = pins.length ? pins : [undefined];
  const lists = useQueries(useMemo(() => Object.fromEntries(asks.map((pin, index) => [String(index), { query: ctx.functions.rows, args: { table: table.table, ...(pin ?? {}), limit } }])), [key, limit, ctx.functions.rows])); // eslint-disable-line react-hooks/exhaustive-deps
  const answers = asks.map((_, index) => lists[String(index)] as Rows | null | undefined | Error);
  // Each row with the machine whose pinned state it was found in, for the state it shows.
  const found = answers.some((answer) => answer === undefined) ? undefined : answers.some((answer) => answer === null) ? null : merge(answers as Rows[], asks.map((pin) => pin?.machine ?? table.machines[0]), limit);
  // While the next page loads, the last one stays.
  const [last, setLast] = useState<{ key: string; rows: Merged } | null>(null);
  useEffect(() => {
    if (found) setLast({ key, rows: found });
  }, [found?.rows.map(({ row }) => row.id).join(","), key]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = found ?? (last?.key === key ? last.rows : undefined);
  const machines = [...new Set(pins.length ? pins.map((pin) => pin.machine) : [table.machines[0]])];
  const manifestOf = (machine: string) => ctx.overview.machines.find((item) => item.name === machine);
  const manifest = manifestOf(machines[0]);
  const name = namer(ctx, useRows(ctx, (rows?.rows ?? []).flatMap(({ row }) => borrowsFrom(ctx, row))));
  // How many: in the pinned states, or in all of them. The same numbers as on the drawing.
  const countsBy = useQueries(useMemo(() => Object.fromEntries(machines.map((machine) => [machine, { query: ctx.functions.counts, args: { machine } }])), [machines.join(","), ctx.functions.counts])); // eslint-disable-line react-hooks/exhaustive-deps
  const counted = machines.map((machine) => countsBy[machine] as Counts | null | undefined | Error);
  const ready = counted.every((counts): counts is Counts => !!counts && !(counts instanceof Error));
  const count = !ready ? undefined : pins.length ? pins.reduce((sum, pin) => sum + ((countsBy[pin.machine] as Counts).counts[pin.kind] ?? 0), 0) : total(counted[0] as Counts);
  const capped = ready && (pins.length ? pins.some((pin) => { const counts = countsBy[pin.machine] as Counts; return counts.capped && (counts.counts[pin.kind] ?? 0) >= counts.limit; }) : (counted[0] as Counts).capped); // prettier-ignore
  const finalOf = (machine: string, kind: string) => !!manifestOf(machine)?.states.find((item) => item.kind === kind)?.final;
  // The rows behind the drawing: all of them, or with states pinned on it, the ones in them. Each state is
  // drawn as its box is (pinned, as it is on the drawing), so the two read as one. With one pinned, every row
  // is in it; with none or several, each row says which state it's in.
  const marked = pins.length !== 1;
  // A query that failed fails the page as one useQuery would (after the hooks, which mustn't be skipped).
  const failed = answers.find((answer) => answer instanceof Error);
  if (failed) throw failed;
  return (
    <aside className="mv-side">
      <header className="mv-side-head">
        <h2>
          {typeName(table.table, ctx.config)}
          {pins.length > 0 && <span className="mv-side-in">in</span>}
          {pins.slice(0, -1).map((pin) => (
            <StateMark key={`${pin.machine}.${pin.kind}`} kind={pin.kind} final={finalOf(pin.machine, pin.kind)} picked />
          ))}
          {/* The last state and the count wrap together, so a narrow panel never leaves the number on a line of its own. */}
          <span className="mv-side-last">
            {pins.slice(-1).map((pin) => (
              <StateMark key={`${pin.machine}.${pin.kind}`} kind={pin.kind} final={finalOf(pin.machine, pin.kind)} picked />
            ))}
            {count !== undefined && <span className="mv-total">{`${count}${capped && count > 0 ? "+" : ""}`}</span>}
          </span>
        </h2>
        {pins.length > 0 && (
          <a className="mv-iconbtn" href={link.type(table.table)} aria-label="Show every state" title="Show every state">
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
          {rows.rows.map(({ row, machine }) => {
            const state = row.states[machine];
            return (
              <li key={row.id}>
                <a href={link.row(row.table, row.id)}>
                  <span className="mv-row-name">{name(row)}</span>
                  {marked && state && <StateMark kind={state.kind} final={finalOf(machine, state.kind)} />}
                  {state?.timers.map((timer) => (
                    <Countdown key={timer.event} timer={timer} total={manifestOf(machine)?.states.find((item) => item.kind === state.kind)?.timers.find((item) => item.event === timer.event)?.after} since={state.since} />
                  ))}
                  <InState at={state?.since} kind={state?.kind} />
                  <Icon name="chevron" size={11} className="mv-row-go" />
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

type Merged = { rows: { row: RowSummary; machine: string }[]; more: boolean; capped: boolean };
/** Several states' rows as one list: newest first, each once, cut to `limit`; more if any had more or the cut left some out. */
function merge(lists: Rows[], machines: string[], limit: number): Merged {
  const seen = new Set<string>();
  const all = lists
    .flatMap((list, index) => list.rows.map((row) => ({ row, machine: machines[index] })))
    .sort((p, q) => q.row.createdAt - p.row.createdAt)
    .filter(({ row }) => !seen.has(row.id) && !!seen.add(row.id));
  return { rows: all.slice(0, limit), more: all.length > limit || lists.some((list) => list.more), capped: lists.some((list) => list.capped) };
}

/** A state, drawn small the way its box is on the drawing: a rounded box, double-bordered if it's final. */
const StateMark = ({ kind, final, picked }: { kind: string; final?: boolean; picked?: boolean }) => <span className={`mv-kind ${final ? "final" : ""} ${picked ? "picked" : ""}`}>{human(kind)}</span>;

const Since = ({ at, title }: { at: number; title?: string }) => (
  <time className="mv-since" title={title ?? fullTime(at)}>
    {ago(at, useNow())}
  </time>
);
/**
 * How long a row has been in its state: one meaning everywhere a list gives a time. With no move in its
 * recent history (it was in this state before history was kept, or moved long ago), a quiet dash.
 */
function InState({ at, kind }: { at?: number; kind?: string }) {
  const now = useNow();
  const where = kind ? `In ${human(kind)}` : "In this state";
  return at === undefined ? (
    <span className="mv-since" title={`${where} since before its recent history`}>
      –
    </span>
  ) : (
    <Since at={at} title={now - at < 5_000 ? `${where} since just now` : `${where} for ${ago(at, now)}, since ${fullTime(at)}`} />
  );
}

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
        {starts.length > 1 && <FieldInput field={{ name: "type", type: "choice", optional: false, options: starts }} value={event} onChange={(value) => value && setEvent(value)} options={starts.map((start) => ({ value: start, label: start }))} />}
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
  const tableOf = (machine: string) => ctx.overview.machines.find((item) => item.name === machine)?.table;
  // Every row this page names by ID: in its fields, in its states' data, as a sender in its history, and the
  // rows it and its parent may borrow a name from. Looked up once, so each shows by name.
  const named = useRows(ctx, row ? refsOn(ctx, info, row, tableOf) : [], true);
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
  // The rows this page knows by name: itself, its parent and its children, and the ones it looked up.
  const known = new Map<string, RowSummary>([...named, [row.summary.id, row.summary], ...(row.parent ? [[row.parent.id, row.parent] as const] : []), ...row.children.flatMap((child) => child.rows.map((each) => [each.id, each] as const))]);
  const name = namer(ctx, known);
  const ref: RowOnDiagram["ref"] = (refTable, refId) => {
    const hit = known.get(refId);
    const at = hit?.table ?? refTable;
    return { label: hit ? name(hit) : shortId(refId), href: at && ctx.overview.tables.some((item) => item.table === at) ? link.row(at, refId) : undefined };
  };
  if (row.parent) crumbs.splice(crumbs.length - 1, 0, { label: name(row.parent), href: link.row(row.parent.table, row.parent.id) });
  // Its own fields (not the machines'), whole: the page has the document, so nothing is cut or left out.
  const own = (info.fields.length ? info.fields.map((field) => field.name) : Object.keys(row.summary.fields)).filter((field) => row.doc[field] !== undefined).map((field) => [field, row.doc[field]] as const);
  return (
    <>
      <Bar crumbs={[...crumbs, { label: name(row.summary, row.machines[0]?.survey?.state) }]}>
        <Legend row send={ctx.canSend} />
      </Bar>
      <Split
        main={
          <>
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
                    path={pathOf(ctx.config, each.machine)}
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
            <Children key={child.table} ctx={ctx} child={child} name={name} />
          ))}
          </>
        }
        side={
        <div className="mv-sides">
          {own.length > 0 && (
            <section className="mv-side-part">
              <dl className="mv-fields">
                {own.map(([field, value]) => {
                  const target = info.fields.find((item) => item.name === field);
                  const to = target?.type === "id" && typeof value === "string" && target.table ? ref(target.table, value) : undefined;
                  return (
                    <div key={field}>
                      {/* "Account id" is just "Account": the value is the account, by name. */}
                      <dt>{to ? human(field.replace(/_?[iI]d$/, "")) : human(field)}</dt>
                      <dd>{to ? to.href ? <a href={to.href}>{to.label}</a> : to.label : <FieldValue value={value} />}</dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          )}
          {row.machines.map((each) => (
            <section className="mv-side-part" key={each.machine}>
              <History name={row.machines.length > 1 ? human(each.machine) : "History"} facts={each.history} more={each.historyMore} refOf={(machine, refId) => ref(tableOf(machine), refId)} />
            </section>
          ))}
        </div>
        }
      />
    </>
  );
}

/** The rows a row's page names by ID. */
function refsOn(ctx: Ctx, info: TableInfo, row: RowView, tableOf: (machine: string) => string | undefined): Ref[] {
  const refs: Ref[] = [...borrowsFrom(ctx, row.summary), ...(row.parent ? borrowsFrom(ctx, row.parent) : [])];
  for (const field of info.fields) if (field.type === "id" && field.table && typeof row.doc[field.name] === "string") refs.push({ table: field.table, id: row.doc[field.name] as string });
  for (const each of row.machines) {
    const ids = each.survey ? ctx.overview.details[each.machine]?.ids[each.survey.kind] : undefined;
    for (const [field, table] of Object.entries(ids ?? {})) if (typeof each.survey!.state[field] === "string") refs.push({ table, id: each.survey!.state[field] as string });
    for (const fact of each.history) {
      const by = byOf(fact.by);
      const table = by.sender === "link" && by.id ? tableOf(by.name) : undefined;
      if (table && by.id) refs.push({ table, id: by.id });
    }
  }
  return refs.filter((ref) => ref.id !== row.summary.id);
}

/**
 * A field's value, whole: text wraps (a long one shows a few lines, and the rest on a click), a number is
 * rounded, a time says how long ago, and an object or a list is one short line that opens into its fields.
 */
function FieldValue({ value, depth = 0 }: { value: unknown; depth?: number }) {
  const [open, setOpen] = useState(false);
  const now = useNow();
  if (value === null || value === undefined || (typeof value === "string" && !value)) return <span className="mv-value none">none</span>;
  if (isTime(value)) return <span title={fullTime(value)}>{value > now ? `in ${span(value - now)}` : `${ago(value, now)} ago`}</span>;
  if (typeof value === "number") return <span title={String(value)}>{num(value)}</span>;
  if (typeof value === "boolean") return <>{value ? "yes" : "no"}</>;
  if (typeof value === "string") return <Clamp text={value} />;
  const entries = Array.isArray(value) ? value.map((item, index) => [String(index + 1), item] as const) : Object.entries(value as Record<string, unknown>).filter(([field]) => !field.startsWith("_"));
  if (!entries.length) return <span className="mv-value none">none</span>;
  return (
    <span className="mv-value object">
      <button className={`mv-disclose ${open ? "open" : ""}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        <Icon name="chevron" size={10} />
        <span>{open ? (Array.isArray(value) ? `${entries.length} items` : `${entries.length} fields`) : brief(value)}</span>
      </button>
      {open && (
        <dl className="mv-fields nested">
          {entries.slice(0, 50).map(([field, item]) => (
            <div key={field}>
              <dt>{Array.isArray(value) ? field : human(field)}</dt>
              <dd>{depth < 3 ? <FieldValue value={item} depth={depth + 1} /> : brief(item)}</dd>
            </div>
          ))}
        </dl>
      )}
    </span>
  );
}

/** Text that wraps, and past a few lines is cut until it's clicked. */
function Clamp({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 160 || text.split("\n").length > 4;
  if (!long) return <span className="mv-value text">{text}</span>;
  return (
    <button className={`mv-value text clamp ${open ? "open" : ""}`} onClick={() => setOpen(!open)} title={open ? undefined : "Show all"}>
      {text}
    </button>
  );
}

const SHOWN_CHILDREN = 10;
/** A row's children (a project's versions), newest first: each a line with its state and any timer, the first ten and then "n more". */
function Children({ ctx, child, name }: { ctx: Ctx; child: RowView["children"][number]; name: (row: RowSummary) => string }) {
  const [all, setAll] = useState(false);
  const shown = all ? child.rows : child.rows.slice(0, SHOWN_CHILDREN);
  const hidden = child.rows.length - shown.length;
  return (
    <section className="mv-panel mv-children">
      <header className="mv-panel-head">
        <a className="mv-type-head" href={link.type(child.table)}>
          <h2>{typeName(child.table, ctx.config)}</h2>
          <span className="mv-total">{`${child.rows.length}${child.more ? "+" : ""}`}</span>
          <Icon name="chevron" size={12} className="mv-type-go" />
        </a>
      </header>
      <ul className="mv-kids">
        {shown.map((each) => (
          <ChildRow key={each.id} ctx={ctx} row={each} name={name(each)} />
        ))}
        {hidden > 0 && (
          <li>
            <button className="mv-more" onClick={() => setAll(true)}>
              {hidden} more
            </button>
          </li>
        )}
      </ul>
    </section>
  );
}

// A child row: its name, the state each of its machines is in (quiet once it's final), a ring for a running timer, and when it last moved.
function ChildRow({ ctx, row, name }: { ctx: Ctx; row: RowSummary; name: string }) {
  const states = Object.entries(row.states);
  return (
    <li>
      <a href={link.row(row.table, row.id)}>
        <span className="mv-kid-name">{name}</span>
        {states.map(([machine, state]) => {
          const manifest = ctx.overview.machines.find((item) => item.name === machine);
          const info = manifest?.states.find((item) => item.kind === state.kind);
          return (
            <span className="mv-kid-state" key={machine}>
              <StateMark kind={state.kind} final={info?.final} />
              {state.timers.map((timer) => (
                <Countdown key={timer.event} timer={timer} total={info?.timers.find((item) => item.event === timer.event)?.after} since={state.since} />
              ))}
            </span>
          );
        })}
        <InState at={states[0]?.[1].since} kind={states[0]?.[1].kind} />
      </a>
    </li>
  );
}

/**
 * The row's history, newest first: who sent it, the event, where it went. A refused or ignored event is
 * quiet, with its lock. The same thing sent again and again in a row (two dozen Edits) is one line, "×24",
 * that opens. Steps made in one go (one mutation) share a time, so it's said once beside them, and the
 * exact time is on hover.
 */
function History({ name, facts, more, refOf }: { name: string; facts: HistoryEntry[]; more: boolean; refOf: (machine: string, id: string) => { label: string; href?: string } }) {
  const [opened, setOpened] = useState<Set<number>>(new Set());
  // Runs of the same fact: same kind, event, sender, from and to.
  const runs: HistoryEntry[][] = [];
  for (const fact of facts) {
    const last = runs[runs.length - 1]?.[0];
    if (last && last.kind === fact.kind && last.event === fact.event && last.by === fact.by && last.from === fact.from && last.to === fact.to) runs[runs.length - 1].push(fact);
    else runs.push([fact]);
  }
  // Then runs within a second of each other: one mutation's steps, which a clock can't tell apart.
  const groups: { run: HistoryEntry[]; index: number }[][] = [];
  runs.forEach((run, index) => {
    const last = groups[groups.length - 1];
    const prev = last?.[last.length - 1].run;
    if (prev && prev.length === 1 && run.length === 1 && Math.abs(prev[0].at - run[0].at) < 1000) last.push({ run, index });
    else groups.push([{ run, index }]);
  });
  const toggle = (index: number) => setOpened((now) => new Set(now.has(index) ? [...now].filter((each) => each !== index) : [...now, index]));
  const line = (fact: HistoryEntry, times?: number, index?: number) => {
    const by = byOf(fact.by);
    const from = by.sender === "link" && by.id ? refOf(by.name, by.id) : undefined;
    const who = by.sender === "link" ? `${human(by.name)} ${from?.label ?? ""}` : by.sender === "operator" ? `Operator, as ${by.name}` : human(by.name);
    // Where it went, unless it stayed, or the event's name already says it ("Dropped" to Dropped).
    const went = fact.kind === "step" && fact.from !== fact.to && human(fact.to) !== human(fact.event);
    return (
      <>
        <Icon name={by.sender} size={13} title={who} />
        <span className="mv-fact">
          {fact.kind === "purged" ? "Purged" : human(fact.event)}
          {times && times > 1 && <span className="mv-times">×{times}</span>}
          {went && <em>{human(fact.to)}</em>}
          {fact.kind === "refused" && <Icon name="lock" size={12} className="mv-fact-no" title={`Refused${fact.reasons.length ? `: ${fact.reasons.join(" ")}` : ""}`} />}
          {fact.kind === "ignored" && <Icon name="link" size={12} className="mv-fact-no" title={`It moved, but a machine it told refused${fact.reasons.length ? `: ${fact.reasons.join(" ")}` : ""}`} />}
        </span>
        {index !== undefined && <Icon name="chevron" size={10} className={`mv-run-go ${opened.has(index) ? "open" : ""}`} />}
      </>
    );
  };
  return (
    <section className="mv-history">
      <h3>{name}</h3>
      <ol>
        {groups.map((group, at) => {
          const first = group[0].run;
          const single = group.length === 1 && first.length > 1;
          const open = single && opened.has(group[0].index);
          const range = single ? `${fullTime(first[first.length - 1].at)} to ${fullTime(first[0].at)}` : undefined;
          return (
            <li key={`${first[0].at}:${at}`} className={`mv-when ${group.length > 1 ? "many" : ""}`}>
              <ol>
                {group.map(({ run, index }) =>
                  run.length > 1 ? (
                    <li key={index} className={`${run[0].kind} run ${at === 0 ? "newest" : ""}`}>
                      <button className="mv-run" onClick={() => toggle(index)} aria-expanded={opened.has(index)}>
                        {line(run[0], run.length, index)}
                      </button>
                      {opened.has(index) && (
                        <ol className="mv-run-all">
                          {run.map((fact, each) => (
                            <li key={each} className={fact.kind} title={fullTime(fact.at)}>
                              {line(fact)}
                              <Since at={fact.at} />
                            </li>
                          ))}
                        </ol>
                      )}
                    </li>
                  ) : (
                    <li key={index} className={`${run[0].kind} ${at === 0 && index === 0 ? "newest" : ""}`} title={run[0].reasons.join(" ") || undefined}>
                      {line(run[0])}
                    </li>
                  ),
                )}
              </ol>
              {!open && <Since at={first[0].at} title={range} />}
            </li>
          );
        })}
        {facts.length === 0 && <li className="mv-none">No history</li>}
      </ol>
      {more && <p className="mv-note">Older steps aren't shown.</p>}
    </section>
  );
}
