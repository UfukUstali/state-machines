# The docs site

Traditional step-by-step documentation for `@convex-dev/state-machines`, styled
as a chalkboard, with inline statecharts drawn by the real viewer (page 1's with
made-up orders moving through it), reference pages, and a live playground. Early and unlisted:
https://convex-state-machines-docs.mikeysee.workers.dev

- `src/guide/`: six numbered guide pages (`01-overview.mdx` through `06-viewer.mdx`),
  shared `DocsLayout.tsx`, `Guide.tsx`, and inline `Figure.tsx` components drawn by
  the real viewer: the `overview` and `orders` figures on page 1 (`orders` is
  `LiveOrders.tsx`, its made-up crowd `orderCrowd.ts`), the `viewer` figure on page 6.
  Page 2 has `OrderStory.tsx` and the migrations `Video.tsx` (its poster is
  `migrations-poster.jpg`; nothing loads from YouTube until it's played), page 3
  `ChalkNotes.tsx`. The `states`, `rules`, `descriptions` and `calling` figure kinds
  and `PlayBoard.tsx` are on no page.
- `src/reference/*.mdx`: written from the root README by `node site/scripts/reference.mjs`.
  Edit the README, then run it. A link to the tea example's README goes to its Examples page; any other link into
  `examples/` goes to the file or folder on GitHub.
- `src/data/tea.json`, `src/data/tea-limits.json`: the tea example's order
  machine and its sugar limit, from `npx tsx site/scripts/manifests.ts`, which also writes `src/data/examples.json`. Rerun when the
  machine changes. Every figure, and the made-up orders' moves, draw from these.
- `src/examples/`: the Examples pages (4 Dec 2026). `scenarios.ts` is the list of examples shown, with each card's
  line and tags, and the GitHub base every link uses. `Gallery.tsx` is `/examples` (`CardPicture.tsx` draws a card's
  machine small), `Examples.tsx` routes `/examples/<id>` to its page in `pages/*.mdx`, and `Machines.tsx` draws an
  example's live figures. The pages are written by `npx tsx site/scripts/examples.ts` from each example's README
  (its "It shows:" and "Files" lists) and its machines' files: edit those, then run it. `src/data/examples.json`
  holds the shown machines, from `scripts/manifests.ts`. `scripts/examples.test.ts` checks the machines, the files,
  that the pages are current, and that every GitHub link points at something in the repo.
- `src/intro/`: the loading intro (4 Dec 2026), two erasers clapping chalk dust over the page once a browser
  session. `timeline.ts` is where everything is when (unit-tested), `dust.ts` the dust, `Intro.tsx` the overlay,
  mounted in `main.tsx`. Add `?intro=1` to any address to see it again, for example
  https://convex-state-machines-docs.mikeysee.workers.dev/?intro=1. It never plays with reduced motion.
- `src/Playground.tsx`: the viewer on the tea example (`examples/tea`), deployed to
  its own Convex project (`mikec:state-machines-playground`, dev deployment
  `disciplined-falcon-742`). It has `MACHINES_VIEWER`, `MACHINES_VIEWER_SEND`,
  `DEMO_RESET` and `MACHINES_VIEWER_MAX_ROWS` set, so anyone can send and create,
  up to the row cap, and it starts again from `seed:seed` every hour (`convex/demo.ts`).
  To push a change to it, copy the example's `convex/` into a folder whose `.env.local`
  points there and run `npx convex dev --once`.
- `src/PlaygroundControls.tsx`: the playground's buttons, above the viewer. They call the
  example's `convex/playground.ts` (place, next move, skip a wait, remove, clear finished, start
  again), which act only where `DEMO_RESET` is on. `src/openOrder.ts` reads the order open in the
  viewer from its hash.

```bash
npm install
npm run dev      # http://localhost:5193
npm run deploy   # build, then wrangler deploy to Cloudflare
```

Narrow checks, from the repo root:

```sh
taskpolicy -b npm test --prefix site
taskpolicy -b npm run build --prefix site
PLAYWRIGHT_FROM=/folder/with/playwright taskpolicy -c utility node site/scripts/docs-check.mjs
```

The browser check verifies all six guide pages, visible step numbers at every
width (320/390/1280/1440/2400px), Previous/Next navigation, legacy URL redirects,
reference pages, the loading intro (over the page from its first frame, gone within 2.5s, ended by any press that still does its job, once a session, none with reduced motion, `?intro=1`, 390px, WebKit, and screenshots of its moments named `intro-*`), page 1's made-up orders (they move, pause, wait off screen and in a
hidden tab, step one move a click with reduced motion, and never shift the page), page
2's tea-order sketch and video (nothing from YouTube before it's played), page 3's chalk
notes, panning, zooming, opening states and the resize grip on diagram figures, the
Examples (the nav entry, five drawn cards that are one link each and open their pages, each page's diagrams, rules
and GitHub links, nothing off the side at 390/320px, WebKit), the playground and its buttons (net zero on the shared shop: one order placed and removed, Start
again never pressed, failures faked in the browser), and chalkboard-theme isolation against light system/saved preferences.
`DOCS_URL` and `DOCS_SHOTS` override the URL and screenshot folder.
