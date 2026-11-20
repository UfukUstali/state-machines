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
const LONG: [number, string][] = [[86_400_000, "day"], [3_600_000, "hour"], [60_000, "minute"], [1_000, "second"]]; // prettier-ignore
/** A duration in words, for a sentence: 3600000 is "1 hour", 1800000 is "30 minutes". */
export function inWords(ms: number) {
  for (const [size, unit] of LONG) if (ms >= size) {
    const n = Math.floor(ms / size);
    return `${n} ${unit}${n === 1 ? "" : "s"}`;
  }
  return "a moment";
}
export const fullTime = (at: number) => new Date(at).toLocaleString();

/** States that read as a way of going wrong. The layout keeps them off the happy path. */
export const unhappy = (kind: string) => /fail|error|cancel|reject|time[d_]*out|expire|delete|abandon|declin|denied|suspend|block|void|lost|refund|remov|revok|dead|abort|invalid|banned|lapse/i.test(kind);

const NAMES = ["name", "title", "label", "displayName", "email", "username", "slug", "subject", "key"];
/** A field that reads as a name: one of NAMES, or one that ends in "name" or "title" ("houseName"), but not a file's. */
export const nameLike = (field: string) => NAMES.includes(field) || (/(name|title)$/i.test(field) && !/file|path|url/i.test(field));
/** The first name-like string among some fields: the NAMES first, in order, then the rest. */
export function nameIn(fields: Record<string, unknown>) {
  for (const field of NAMES) if (typeof fields[field] === "string" && fields[field]) return fields[field] as string;
  for (const [field, value] of Object.entries(fields)) if (nameLike(field) && typeof value === "string" && value) return value;
  return undefined;
}
/**
 * A row's name: the config's, else a name-like field, else its number, else the end of its ID. A page that
 * knows more passes `more`: a name from the row's state's data, or from a row it names by ID (an approval's
 * member), tried after its own fields and before its ID.
 */
export function labelOf(row: RowSummary, config?: ViewerConfig, more?: () => string | undefined) {
  const label = config?.tables?.[row.table]?.label;
  if (typeof label === "function") return label(row);
  if (label && typeof row.fields[label] === "string" && row.fields[label]) return row.fields[label] as string;
  const own = nameIn(row.fields);
  if (own) return own;
  for (const field of ["number", "index", "position"]) if (typeof row.fields[field] === "number") return `#${row.fields[field]}`;
  // A season's row (a competition) is called by its year.
  if (typeof row.fields.year === "number") return String(row.fields.year);
  return more?.() || shortId(row.id);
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

/** A number as a person would write it: 1.86998 is "1.87". Whole numbers as they are: many are IDs (an OSM id), where "11,295,259" would mislead. */
export function num(n: number) {
  if (Number.isInteger(n)) return String(n);
  const size = Math.abs(n);
  return n.toLocaleString(undefined, { maximumFractionDigits: size >= 100 ? 0 : size >= 1 ? 2 : 4, useGrouping: false });
}
/** A number that's a moment: milliseconds since 1970, between 1973 and 2286. */
export const isTime = (value: unknown): value is number => typeof value === "number" && value > 1e11 && value < 1e13;
/** An object or a list in one short line: a list's items or its length, an object's name or its first few fields. */
export function brief(value: unknown): string {
  if (value === null || value === undefined) return "none";
  if (typeof value === "number") return num(value);
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    if (!value.length) return "none";
    // A short list says its items (one source says its title); a long one, how many.
    const text = value.length <= 3 ? value.map(brief).join(", ") : "";
    return text && text.length <= 44 ? text : `${value.length} ${value.length === 1 ? "item" : "items"}`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([field]) => !field.startsWith("_"));
  const named = nameIn(value as Record<string, unknown>);
  if (named) return named;
  // Else its first bit of prose ("12 Spinnaker Boulevard, ..."), which says more than its keys do.
  const prose = entries.find(([, item]) => typeof item === "string" && item.includes(" "));
  if (prose) return prose[1] as string;
  if (!entries.length) return "none";
  const shown = entries.slice(0, 3).map(([field, item]) => `${human(field).toLowerCase()} ${typeof item === "object" && item !== null ? (Array.isArray(item) ? `${item.length} items` : "…") : brief(item)}`);
  return shown.join(" · ") + (entries.length > 3 ? ` · +${entries.length - 3}` : "");
}
