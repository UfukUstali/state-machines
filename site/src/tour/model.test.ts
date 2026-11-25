import { describe, expect, it } from "vitest";
import { advance, eventProblem, fresh, manifestFor, rulesFor } from "./model";

describe("the local chapter preview", () => {
  it("refuses duplicate and out-of-order events without changing the state", () => {
    const rules = rulesFor(1);
    expect(advance(fresh(), rules, "SUCCEEDED", 1).result).toMatchObject({ status: "rejected", code: "NOT_ACCEPTED" });
    const building = advance(fresh(), rules, "BUILD", 2);
    const duplicate = advance(building, rules, "BUILD", 3);
    expect(duplicate.state).toEqual(building.state);
    expect(duplicate.result).toMatchObject({ status: "rejected", code: "NOT_ACCEPTED" });
    expect(advance(duplicate, rules, "SUCCEEDED", 4).state).toEqual({ kind: "ready" });
  });
  it("uses edited event names and targets in both the preview and manifest", () => {
    const rules = rulesFor(2, "START", "ready");
    expect(advance(fresh(), rules, "BUILD", 1).result).toMatchObject({ status: "rejected", code: "INVALID_EVENT" });
    expect(advance(fresh(), rules, "START", 2).state).toEqual({ kind: "ready" });
    expect(manifestFor(rules).transitions.find((move) => move.from === "noApp")).toMatchObject({ event: "START", to: "ready" });
    for (const reserved of ["", "BAD NAME", "SUCCEEDED", "TIMED_OUT", "RETRY", "CREATE", "<SCRIPT>"]) expect(eventProblem(reserved)).toBeTruthy();
    expect(eventProblem("START_2")).toBeNull();
  });
  it("allows exactly three attempts, then keeps the last state on refusal", () => {
    const rules = rulesFor(3);
    let preview = advance(fresh(), rules, "BUILD", 1);
    for (const at of [2, 3]) preview = advance(preview, rules, "RETRY", at);
    expect(preview.state).toEqual({ kind: "building", attempt: 3 });
    const blocked = advance(preview, rules, "RETRY", 4);
    expect(blocked.state).toEqual(preview.state);
    expect(blocked.result).toMatchObject({ status: "rejected", code: "GUARD_BLOCKED" });
  });
  it("keeps a deadline through retries and refusals, and removes it on exit", () => {
    const rules = rulesFor(4);
    const building = advance(fresh(), rules, "BUILD", 100);
    expect(building.deadline).toBe(20_100);
    const retry = advance(building, rules, "RETRY", 200);
    expect(retry.deadline).toBe(building.deadline);
    expect(advance(retry, rules, "BUILD", 300).deadline).toBe(building.deadline);
    expect(advance(retry, rules, "SUCCEEDED", 400).deadline).toBeUndefined();
    const timedOut = advance(retry, rules, "TIMED_OUT", 20_100);
    expect(timedOut.state).toEqual({ kind: "timedOut" });
    expect(timedOut.deadline).toBeUndefined();
    expect(advance(timedOut, rules, "SUCCEEDED", 20_101).state).toEqual(timedOut.state);
    expect(fresh()).toEqual({ state: { kind: "noApp" }, history: [] });
  });
});
