# The docs site

A guided tour that builds Let's Build It's version machine step by step, with the real viewer beside it, plus reference pages and a playground. Early and unlisted: https://convex-state-machines-docs.mikeysee.workers.dev

- `src/tour/tour.mdx`: the tour's text. `src/tour/Stage.tsx`: the picture beside each step.
- `src/reference/*.mdx`: written from the root README by `node site/scripts/reference.mjs`. Edit the README, then run it.
- `src/data/*.json`: every example's machines, from `npx tsx site/scripts/manifests.ts`. Rerun when a machine changes.
- `src/Playground.tsx`: the viewer on the Let's Build It example, deployed to its own Convex project (`mikec:state-machines-playground`, dev deployment `disciplined-falcon-742`). It has `MACHINES_VIEWER`, `MACHINES_VIEWER_SEND`, `DEMO_RESET` and `MACHINES_VIEWER_MAX_ROWS` set, so anyone can send and create, at most 40 projects, and it starts again from `seed:spread` every hour (`convex/demo.ts`). To push a change to it, copy the example's `convex/` into a folder whose `.env.local` points there and run `npx convex dev --once`.

```bash
npm install
npm run dev      # http://localhost:5193
npm run deploy   # build, then wrangler deploy to Cloudflare
```
