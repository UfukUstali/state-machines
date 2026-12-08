import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ts from "typescript";
import { afterAll, describe, expect, test } from "vitest";
import { stateFieldsOf } from "./utils.js";

// Where stateFieldsOf finds the app's DataModel, which RuleTester's one fixture can't vary.

const dir = mkdtempSync(join(tmpdir(), "machines-lint-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** An app whose codegen wrote `_generated/<name>`, as TypeScript sees it. */
function app(folder, name) {
  const generated = join(dir, folder, "_generated");
  mkdirSync(generated, { recursive: true });
  writeFileSync(join(generated, name), `export type DataModel = { projects: { document: { state: { kind: "noApp" } } } };`);
  const program = ts.createProgram([join(generated, name)], { noLib: true });
  const checker = program.getTypeChecker();
  return {
    types: { program, checker, typeOfSymbol: (symbol) => checker.getTypeOfSymbol(symbol) },
    filename: join(dir, folder, "file.ts"),
  };
}

const owned = new Map([["projects", ["state"]]]);

describe("stateFieldsOf", () => {
  test('reads dataModel.ts, which codegen writes with `fileType: "ts"`', () => {
    const { types, filename } = app("ts", "dataModel.ts");
    expect(stateFieldsOf(types, filename)).toEqual(owned);
  });

  test("reads it for a Windows path, which ESLint gives with backslashes", () => {
    const { types, filename } = app("windows", "dataModel.d.ts");
    expect(stateFieldsOf(types, filename.replaceAll("/", "\\"))).toEqual(owned);
  });
});
