# The docs site

A Convex Explained-style chapter reader, plus the full linked-machines example,
reference pages and a playground. Early and unlisted:
https://convex-state-machines-docs.mikeysee.workers.dev

- `src/tour/tour.mdx`: five short chapters. `Tour.tsx` owns chapter navigation.
- `src/tour/Experiment.tsx` and `model.ts`: local teaching previews drawn by the
  viewer. The preview's rules drive its diagram and accepted events. They are
  explicitly local simulations, not the Convex runtime.
- `src/tour/LiveProject.tsx`: the last chapter sends BUILD to an existing project
  on the playground and subscribes to its stored state.
- `src/tour/example.mdx`: the earlier detailed tour, preserved at `/example`.
- `src/tour/reader.css`: the chosen warm dark chapter appearance. Only the tour
  uses it; reference pages and the playground keep their existing appearance.
- `src/reference/*.mdx`: written from the root README by `node site/scripts/reference.mjs`. Edit the README, then run it.
- `src/data/*.json`: every example's machines, from `npx tsx site/scripts/manifests.ts`. Rerun when a machine changes.
- `src/Playground.tsx`: the viewer on the Let's Build It example, deployed to its own Convex project (`mikec:state-machines-playground`, dev deployment `disciplined-falcon-742`). It has `MACHINES_VIEWER`, `MACHINES_VIEWER_SEND`, `DEMO_RESET` and `MACHINES_VIEWER_MAX_ROWS` set, so anyone can send and create, at most 40 projects, and it starts again from `seed:spread` every hour (`convex/demo.ts`). To push a change to it, copy the example's `convex/` into a folder whose `.env.local` points there and run `npx convex dev --once`.

```bash
npm install
npm run dev      # http://localhost:5193
npm run deploy   # build, then wrangler deploy to Cloudflare
```

Narrow checks, from the repo root:

```sh
taskpolicy -b node_modules/.bin/vitest run --config site/vitest.config.ts
taskpolicy -b npm run build --prefix site
PLAYWRIGHT_FROM=/folder/with/playwright taskpolicy -c utility node site/scripts/reader-check.mjs
```

The browser check expects the dev server on port 5193, writes screenshots to
`/tmp/state-machines-chapter-check`, and starts a build on the shared demo, waits
for its server-side timeout, then starts another with RETRY.
`READER_URL` and `READER_SHOTS` override the URL and screenshot folder. It checks
chapter/history navigation, edits, refusals, guards, timers, settings isolation,
responsive layouts, and double-click protection for the live send.
