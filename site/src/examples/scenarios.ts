// The examples the Examples pages show, in their order: one line each. To show another, add it here (its README
// section and its machines), then run scripts/manifests.ts and scripts/examples.ts. The words on each page come
// from the README; the card's line and tags are the site's own.

/** The repo on GitHub, and the branch the site's links point at. */
export const GITHUB = "https://github.com/convex/state-machines";
export const BRANCH = "deadline-timers";
export const githubFolder = (path: string) => `${GITHUB}/tree/${BRANCH}/${path}`;
export const githubFile = (path: string) => `${GITHUB}/blob/${BRANCH}/${path}`;

export type Scenario = {
  /** Its page is /examples/<id>. */
  id: string;
  name: string;
  /** The card's line. */
  line: string;
  tags: string[];
  /** The example app's folder under examples/. */
  app: "tea" | "business" | "coordination";
  /** Its `## N. Title` section in the app's README; none where the whole README is the one example. */
  section?: string;
  /** Its folder, from the app's own folder. */
  folder: string;
  /** Its machines, by name, the card's picture first. */
  machines: string[];
};

export const scenarios: Scenario[] = [
  {
    id: "tea",
    name: "Tea order",
    line: "Refunded if nobody starts it in 2 minutes, steeps for 3, and goes cold after 15 on the counter. The app the guide teaches with.",
    tags: ["Timers", "Roles", "A guard"],
    app: "tea",
    folder: "",
    machines: ["order"],
  },
  {
    id: "subscription",
    name: "SaaS subscription",
    line: "A 14-day trial, retries on days 1, 3 and 7 when a payment fails, 3 days' grace, and pausing until a date.",
    tags: ["Timers", "Webhooks", "Retries"],
    app: "business",
    section: "SaaS subscription",
    folder: "convex/subscription",
    machines: ["subscription"],
  },
  {
    id: "order",
    name: "E-commerce order",
    line: "A free cancellation window, shared stock and a payment provider. Payment and fulfillment are two machines on the one row.",
    tags: ["Two machines, one row", "Timers", "Webhooks"],
    app: "business",
    section: "E-commerce order",
    folder: "convex/order",
    machines: ["payment", "fulfillment"],
  },
  {
    id: "jobs",
    name: "AI generation jobs",
    line: "A queue that workers outside Convex drain, with heartbeats and retries after 1, 4 and 16 seconds.",
    tags: ["Queue", "Retries", "Timers"],
    app: "business",
    section: "AI generation jobs",
    folder: "convex/job",
    machines: ["job"],
  },
  {
    id: "lobby",
    name: "Game lobby and match",
    line: "A host, players who ready up, a 10-second countdown, and a winner.",
    tags: ["Parent and children", "Timers", "Roles"],
    app: "coordination",
    section: "Lobby and match",
    folder: "convex/lobby",
    machines: ["match", "player"],
  },
];

/** The example's folder in the repo. */
export const folderOf = (scenario: Scenario) => ["examples", scenario.app, scenario.folder].filter(Boolean).join("/");
