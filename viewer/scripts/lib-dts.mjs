// After tsc writes the viewer's declarations into dist/viewer: its relative imports get
// their `.js` (so apps on "node16"/"nodenext" resolution find them too), and the CSS
// import goes, since the package's JS doesn't import its CSS: the app does, once.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = new URL("../../dist/viewer/", import.meta.url).pathname;
for (const name of readdirSync(dir).filter((file) => file.endsWith(".d.ts"))) {
  const path = join(dir, name);
  const text = readFileSync(path, "utf8")
    .replace(/^import "\.\/style\.css";\n/m, "")
    .replace(/(from |import\()"(\.\/[\w.]+)"/g, (_, lead, spec) => `${lead}"${spec.endsWith(".js") ? spec : `${spec}.js`}"`);
  writeFileSync(path, text);
}
