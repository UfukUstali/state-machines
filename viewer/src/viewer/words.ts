import type { RowSummary, ViewerConfig } from "./types";

/** An identifier as words: "BUILD_SUCCEEDED" is "Build succeeded", "noApp" is "No app". The raw name stays in cards. */
export function human(id: string) {
  const words = id
    .replace(/_+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
export const lower = (id: string) => human(id).toLowerCase();

const UNITS: [number, string][] = [[86_400_000, "d"], [3_600_000, "h"], [60_000, "m"], [1_000, "s"]]; // prettier-ignore
/** 95000 is "1m", 4000 is "4s". */
export function span(ms: number) {
  for (const [size, unit] of UNITS) if (ms >= size) return `${Math.floor(ms / size)}${unit}`;
  return "0s";
}
export const ago = (at: number, now: number) => (now - at < 5_000 ? "now" : span(now - at));
/** A duration as the rules give it: 20000 is "20s", 1209600000 is "14d". */
export const duration = (ms: number) => span(ms);
export const fullTime = (at: number) => new Date(at).toLocaleString();

/** States that read as a way of going wrong. The layout keeps them off the happy path. */
export const unhappy = (kind: string) => /fail|error|cancel|reject|time[d_]*out|expire|delete|abandon|declin|denied|suspend|block|void|lost|refund|remov|revok|dead|abort|invalid|banned|lapse/i.test(kind);

const NAMES = ["name", "title", "label", "displayName", "email", "username", "slug", "subject", "key"];
/** A row's name: the config's, else a name-like field, else its number, else the end of its ID. */
export function labelOf(row: RowSummary, config?: ViewerConfig) {
  const label = config?.tables?.[row.table]?.label;
  if (typeof label === "function") return label(row);
  for (const field of label ? [label] : NAMES) {
    const value = row.fields[field];
    if (typeof value === "string" && value) return value;
  }
  for (const field of ["number", "index", "position"]) if (typeof row.fields[field] === "number") return `#${row.fields[field]}`;
  return shortId(row.id);
}
export const shortId = (id: string) => `…${id.slice(-5)}`;
export const typeName = (table: string, config?: ViewerConfig) => config?.tables?.[table]?.name ?? human(table);

/** Who a history fact was by: a role, the server, a timer, another machine's row, or an operator acting as one of the first two. */
export function byOf(by: string): { sender: "role" | "server" | "timer" | "link" | "operator"; name: string; id?: string } {
  if (by.startsWith("operator as ")) return { sender: "operator", name: by.slice(12) };
  if (by === "server" || by === "timer") return { sender: by, name: by };
  const colon = by.indexOf(":");
  return colon > 0 ? { sender: "link", name: by.slice(0, colon), id: by.slice(colon + 1) } : { sender: "role", name: by };
}
