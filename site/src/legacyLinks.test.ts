import { describe, expect, it } from "vitest";
import { legacyRedirect } from "./legacyLinks";

describe("legacy docs links", () => {
  it("maps old #step-1..7 links to the new guide pages", () => {
    expect(legacyRedirect("/", "#step-1")).toBe("/guide/states");
    expect(legacyRedirect("/", "#step-2")).toBe("/guide/rules");
    expect(legacyRedirect("/", "#step-3")).toBe("/guide/wiring");
    expect(legacyRedirect("/", "#step-4")).toBe("/guide/calling");
    expect(legacyRedirect("/", "#step-5")).toBe("/guide/viewer");
    expect(legacyRedirect("/", "#step-6")).toBe("/guide/viewer");
    expect(legacyRedirect("/", "#step-7")).toBe("/guide/viewer");
  });

  it("maps old #chapter-1..5 and /example links cleanly", () => {
    expect(legacyRedirect("/", "#chapter-1")).toBe("/");
    expect(legacyRedirect("/", "#chapter-3")).toBe("/guide/rules");
    expect(legacyRedirect("/", "#chapter-5")).toBe("/guide/calling");
    expect(legacyRedirect("/example", "")).toBe("/guide/states");
    expect(legacyRedirect("/example", "#example-4")).toBe("/guide/calling");
    expect(legacyRedirect("/guide/diagrams", "")).toBe("/guide/viewer");
  });

  it("leaves current guide and reference paths alone", () => {
    expect(legacyRedirect("/", "")).toBeNull();
    expect(legacyRedirect("/guide/states", "")).toBeNull();
    expect(legacyRedirect("/api", "")).toBeNull();
    expect(legacyRedirect("/playground", "#machine/order")).toBeNull();
  });
});
