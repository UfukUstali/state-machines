// The shapes every prototype shares. `Manifest` is copied from the library's
// own type (src/client/machine.ts), so these prototypes draw from exactly the
// data a real app would hand them: `machines.manifests` from its catalog.

export type Manifest = {
  name: string;
  table: string;
  field: string;
  history: boolean;
  states: { kind: string; data: string[]; final: boolean; timers: { event: string; after?: number; at?: string }[] }[];
  events: { type: string; from: string; fields: string[] }[]; // `from`: a role, "server", or a machine
  callers: Record<string, string>;
  guards: Record<string, string>; // guard name -> the message it refuses with
  transitions: Transition[];
};

export type Transition = {
  from: string; // a state, or "start"
  event: string;
  to: string | null; // null: stays put
  guards: string[];
  effect?: string;
  sends: { machine: string; event: string; onRefused: "rollback" | "ignore" }[];
  creates: { machine: string; event: string }[];
  order?: { index: number; of: number };
};

/**
 * How the app thinks about its tables: which are the things a person would
 * name (a kid, a project, an order), and which row each one belongs to. This
 * is the one piece an app would write by hand on top of its manifests. A table
 * can be an entity without having any machine (a customer, a slot).
 */
export type EntityType = {
  table: string;
  singular: string;
  plural: string;
  /** The table this one's rows belong to, e.g. versions belong to projects. */
  parent?: string;
  /** A table the app itself is "in", like a job queue, shown at the top. */
  system?: boolean;
  names: string[];
};

export type Scenario = {
  id: string;
  title: string;
  /** One line on what the app is. */
  blurb: string;
  manifests: Manifest[];
  entities: EntityType[];
  /** How many top-level rows to make per root table. */
  counts: Record<string, number>;
  seed: number;
};

export type StateValue = { kind: string; data: Record<string, string | number> };

export type HistoryEntry = {
  at: number;
  machine: string;
  event: string;
  from: string; // "start" for a birth
  to: string; // the state after (same as from if it stayed)
  by: string; // a role, "server", a machine name, or "timer"
  /** Set when the event was refused: the guard's message. Nothing changed. */
  refused?: string;
  /** Set when this step came in from another machine's link. */
  via?: { machine: string; rowId: string };
};

export type Timer = { event: string; dueAt: number };

export type Row = {
  _id: string;
  table: string;
  name: string;
  parentId?: string;
  createdAt: number;
  /** Keyed by machine name. A table with two machines has two entries. */
  states: Record<string, StateValue>;
  timers: Record<string, Timer[]>;
  /** Oldest first, every machine on the row interleaved. */
  history: HistoryEntry[];
  /** Simulated guard results: a guard named here refuses on this row. */
  failingGuards: string[];
};

export type World = {
  scenario: Scenario;
  now: number;
  rows: Record<string, Row>;
};

/** What `inspect` says about one event from a row's current state. */
export type Option = {
  machine: string;
  event: string;
  /** Who sends it: a role, "server", a machine (a link), or "timer". */
  by: string;
  fields: string[];
  /** Where it would go if allowed. null: stays put. */
  to: string | null;
  allowed: boolean;
  /** The refusing guard's message, when not allowed. */
  reason?: string;
  transition: Transition;
  /** For a timer's event: when it's due. */
  dueAt?: number;
};
