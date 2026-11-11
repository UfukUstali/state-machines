// `npm run build:viewer` at the repo root: the viewer component into dist/viewer, for
// `@convex-dev/state-machines/viewer`. viewer/ keeps its own dependencies (it isn't a
// workspace), so a fresh clone, CI, `preversion` and `npm pack` install them first. An
// existing viewer/node_modules is left alone: the dev app may be running from it.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";

const viewer = new URL("..", import.meta.url).pathname;
const run = (command) => execSync(command, { cwd: viewer, stdio: "inherit" });
if (!existsSync(`${viewer}node_modules/.bin/vite`)) run("npm ci --no-audit --no-fund");
run("npm run build:lib");
