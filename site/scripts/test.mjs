// `npm run test:site` at the repo root: the docs site's own tests. site/ keeps its own dependencies (it isn't a
// workspace), so a fresh clone and CI install them first. An existing site/node_modules is left alone: the dev
// server may be running from it.
import { execSync } from "node:child_process";
import { existsSync } from "node:fs";

const site = new URL("..", import.meta.url).pathname;
const run = (command) => execSync(command, { cwd: site, stdio: "inherit" });
if (!existsSync(`${site}node_modules/.bin/vitest`)) run("npm ci --no-audit --no-fund");
run("npm test");
