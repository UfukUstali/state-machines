import { describe, expect, test } from "vitest";
import { cutParentLoops } from "./viewer.js";

describe("cutParentLoops", () => {
  test("a book's optional cover photo gives way to the photo's required book", () => {
    const infos = [
      { table: "books", parent: { table: "photos" }, strength: 0 },
      { table: "photos", parent: { table: "books" }, strength: 1 },
      { table: "orders", parent: { table: "books" }, strength: 1 },
    ];
    cutParentLoops(infos);
    expect(infos.map((info) => info.parent?.table ?? null)).toEqual([null, "books", "books"]);
  });

  test("a longer loop loses only its weakest link, and a chain without one is left alone", () => {
    const infos = [
      { table: "a", parent: { table: "b" }, strength: 3 },
      { table: "b", parent: { table: "c" }, strength: 1 },
      { table: "c", parent: { table: "a" }, strength: 2 },
      { table: "d", parent: { table: "e" }, strength: 0 },
      { table: "e", parent: null, strength: 1 },
    ];
    cutParentLoops(infos);
    expect(infos.map((info) => info.parent?.table ?? null)).toEqual(["b", null, "a", "e", null]);
  });
});
