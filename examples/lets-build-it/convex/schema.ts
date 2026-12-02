import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";
import { projectState, versionState } from "./states";

// Let's Build It. Each machine's states are its table's `state` field
// (convex/states.ts). A version's watchdog deadline is part of its state, with
// an index the timers' loop finds due builds by, and the machines' history is
// in the stateMachines component.
// Credits are plain app data on `accounts`: effects spend and refund them.
export default defineSchema({
  // A kid's account, found by their identity's `subject`.
  accounts: defineTable({
    subject: v.string(),
    name: v.string(),
    credits: v.number(),
  }).index("by_subject", ["subject"]),

  projects: defineTable({
    accountId: v.id("accounts"),
    name: v.string(),
    nextNumber: v.number(),
    // The project machine's state (project.ts).
    state: projectState,
  }),

  versions: defineTable({
    projectId: v.id("projects"),
    number: v.number(),
    purpose: v.union(v.literal("create"), v.literal("edit")),
    request: v.string(),
    cost: v.number(),
    // The version machine's state (version.ts), with its watchdog's deadline.
    state: versionState,
  })
    .index("by_project", ["projectId", "number"])
    // A project's newest ready version before a number, without a scan (PROMOTE).
    .index("by_project_state", ["projectId", "state.kind", "number"])
    // The watchdog's due builds, for the timers' loop.
    .index("by_state_timeoutAt", ["state.kind", "state.timeoutAt"]),

  // The pipeline's reports each version took, by the pipeline's own ID, so a
  // retried report runs once (projects.report). Duplicates stop at the boundary.
  reports: defineTable({ versionId: v.id("versions"), reportId: v.string() }).index("by_version", ["versionId", "reportId"]),
});
