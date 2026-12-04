# State-machines docs

Mike reverted from the dark Convex Explained chapter reader (C) back to traditional
step-by-step docs on 30 November 2026, then picked a chalkboard look for them the same
day (over whiteboard, a light editorial notebook and blueprint).

- Keep the traditional two-column docs layout (`Guide` 1..6 + `Reference` in the left
  sidebar, focused single page on the right, Previous/Next links at the bottom).
- The look is a classic classroom green chalkboard (`src/site.css`, `src/Chalk.tsx`,
  `src/chalk/*.{svg,jpg}`), picked on 1 Dec 2026 over lecture-hall black slate and a
  studio board with pinned cream paper sheets: rich hunter-green slate with felt-eraser
  chalk clouds around the edges and a damp-wiped deeper emerald reading lane behind the
  prose for crisp text contrast, inside a beveled oak wood frame on a dark studio wall,
  hand-printed `Shantell Sans` chalk headings, chalk-scribble number badges with dark
  numerals, an oak chalk tray bottom rail, real-pixel `<ChalkFrame>` outlines on code
  and figures, chalk underlines (`<Mark>`), copy buttons on code, and a chalk Shiki theme
  (`chalk-theme.json`). Top bar uses the Convex logo mark + `State Machines` on the left
  with right-aligned short `Guide` / `Playground` / `Reference` links, while the sidebar
  headings carry `Guide (for humans)` and `Reference (for agents)`. Keep the top bar clean (no "Early preview, not released
  yet" text), no "you're here" sidebar label, and no faint corner doodle watermarks.
  Drawn strokes go through the `#chalk` / `#chalk-line` / `#chalk-box` filters; prose,
  code and diagram labels stay crisp. The site runs the viewer's dark theme, re-coloured
  in classroom-green chalk, so figures and the playground match. Keep playful touches
  tied to what the page teaches.
- Guide copy follows Mike's own rewrite of page 1 (1 Dec 2026): short, plain, in his
  voice ("you (or your agent)"), a simple high-level picture of how the parts fit and the
  bits a person touches, with small code samples. No terminology dumps, bold-prefixed
  bullet lists of rules, or edge cases. Those go in the Reference (for agents), which is
  generated from the README by `scripts/reference.mjs`: put new detail in the README's
  reference sections (`How to use it` becomes "Setting it up, in full", plus The pieces,
  API, FAQ...) and rerun the script.
- To explain a code block part by part, wrap it in `<ChalkNotes notes={...}>` (page 3): each part's
  lines light up and a chalk brace and short note draw in beside it as it scrolls into view. Mike
  picked this over build-up, highlight-as-you-scroll and a code-linked diagram (1 Dec 2026). Never
  restyle the code's own lines to do it (that double-spaced them).
- A code box whose source opens with a file-name comment (`// convex/order.ts`, `// convex/functions.ts: a note`,
  `// convex/schema.ts (a note)`) shows it as a header row inside the chalk frame: the name in the code font, the note
  beside it in chalk hand, dimmer, without its colon or brackets, the copy button at the row's right, and a dashed chalk
  line under it. The comment stays in the sources (GitHub draws the README, and it names the file there) and is lifted at
  build time (`src/codeFileName.ts`, after Shiki); a path comment mid-block, or any other comment, stays in the code. On a
  phone the row wraps, a long note under the name. A box without one is unchanged. `ChalkNotes` line numbers count the
  source as written, the file-name comment as line 1.
- Figures have no title header and no caption strip, and never scroll on their own (the diagram fits its
  width). A figure's hint is chalked in the right margin in yellow with an arrow whose stem
  starts at the words and points into the figure (`MarginPointer`); under 1340px it falls
  back into the figure's header. When a state opens (hovered or pinned) and there is open
  chalkboard to the right of the prose column, the figure smoothly expands horizontally into
  that right margin (fading out `MarginPointer` while expanded) so opened and multi-pinned
  states fit without clipping (Mike picked A on 1 Dec 2026; B always-wide and C fixed-width
  auto-pan were passed over). The sidebar sits directly on the chalkboard with no extra patch, wash, or box behind it (1 Dec 2026).
- Page 2 opens with a chalk sketch of the example (`OrderStory.tsx`, added 3 Dec 2026): the tea order's
  journey drawn straight on the board with no box, title or caption, a small line drawing per state (a ticket
  in a queue, a teapot, a cup on the counter, a cup carried off, a coin going back, a cup with no steam) with
  its name under it, the main line left to right and refunded and cold branching off below, and the three
  waits in chalk yellow on their arrows. Names, the shape of the journey and the waits come from the order
  machine's manifest; only the drawings are picked by state name. Under 560px it restacks top to bottom.
  Screen readers get it as one image with a sentence. The owner's words go above it in the .mdx.
- Diagram figures (`overview`, `orders`, and the Examples pages' `machine`) have a chalk resize grip in their bottom
  right corner (3 Dec 2026): drag it (mouse, pen or touch) or use the arrow keys to make the figure wider,
  into the open board to the right of the prose column (up to the board's edge less 28px), and taller (up to
  85% of the window), and the drawing grows with it (`room` and a larger `maxGrow` on the `Diagram`). Never
  smaller than at rest; a double-click (or Home/Escape) puts it back; kept only while the page is open. The
  auto-expand on opening a state still works, and the margin note hides while the figure covers it. Most
  diagrams are wide and short, so the drawing grows only as far as the extra width allows; extra height
  beyond that is empty board around the centred drawing. Any drag on a figure, a pan or a resize, ends
  wherever the button comes up, including outside the window.
- Page 1's overview figure starts bigger (3 Dec 2026): wider than the prose column by 30% of it
  (`OVERVIEW_BIGGER` in `Figure.tsx`), into the open board to its right (never past the board's edge less 28px),
  with the whole drawing, words too, grown to fill it (`wordsFor` on the `Diagram`). With less room it takes what
  there is; with under 24px (phones, tablets) it keeps the column's width. The grip grows it from there, and a
  double-click puts it back there. Its hint stays at rest, hung off the figure's top right corner where there's
  no room beside it. Only the overview starts wider.
- Diagrams zoom (3 Dec 2026), in the guide's figures, the playground and the viewer app: over the dotted board the
  wheel (or a two-finger trackpad scroll) zooms the drawing about the pointer, and a pinch zooms it about the
  fingers (ctrl+wheel in Chrome and Firefox, gesture events in desktop Safari, two fingers on a touch screen,
  which also move it). One finger still scrolls the page, and a pinch on the board never zooms the page. A plain
  wheel zooms only once the pointer has really moved over the board since the page last scrolled, so scrolling
  past a figure with a still pointer never zooms it; a pinch always zooms. From half to 3x the fitted size (words
  at most about 40px), the wheel swallowed at a limit. The drawing is redrawn at each zoom, so it's sharp, inside a
  box that keeps its fitted size: nothing on the page moves, and the board clips it as it does a pan. Back to the
  middle puts the zoom back too.
- The guide is six pages (3 Dec 2026, Mike's own rewrite of the prose): Why state machines, The states, The rules,
  Putting it together, Calling it, The live viewer. The guide shows no Mermaid, and the old `/guide/diagrams`
  link redirects to the viewer's page. The pages use the
  `overview` and `orders` figures (page 1), the `OrderStory` sketch and a `Video` (page 2), `ChalkNotes` (page 3)
  and the `viewer` figure (page 6). The prose in the `.mdx` is
  Mike's: don't reword it.
- Page 1's second figure, `orders` (`LiveOrders.tsx`, 3 Dec 2026), is a small picture of what the live viewer shows,
  with made-up orders moving on their own: the order machine drawn top to bottom with a count on each state, and the
  orders' list beside it (a made-up first name and a state chip each, the viewer's own `mv-kind` chips; under the
  drawing where the figure is under 560px). Its crowd runs in the browser (`orderCrowd.ts`, unit-tested): every move
  is one the manifest allows (start transitions, events, timers with their own durations, the long ones cut to 6
  minutes on its clock), one move every 1.1 to 1.9 seconds, 3 to 6 orders, finished ones leaving 3 moves later (one
  a move at most). The list is packed, in the order the orders were placed: a new one joins the bottom, and the rows
  under one that leaves slide up into its place (at once with reduced motion), in a box as tall as 6 rows, so the
  page never moves. A move shows on the drawing itself: the count badges change and the arrow
  it took lights up in chalk yellow with a dot running along it (the `Diagram`'s `taken` prop), as its row's chip
  changes with a yellow flash. A Pause / Play button in its bar (play moves at once); it waits while off screen or in
  a hidden tab. With reduced motion it starts settled across five states and the button is "Next move", one move a
  click. Its hint says "Made-up orders, moving on their own", its bar links to the playground, and it has one static
  label and no live region. It starts at the column's width, keeps the resize grip, and opens states like the others.
- Page 2's migrations video (`Video.tsx`, 3 Dec 2026): nothing loads from YouTube until it's played. A local poster
  (`src/guide/migrations-poster.jpg`, the video's own thumbnail) with a chalk play button in a chalk frame, swapped on
  the click for the `youtube-nocookie.com` player (autoplay, focus moves to it), and the title under it as a plain link
  to the video's YouTube page in a new tab. The site sets no Content-Security-Policy.
- Page 3's code sample carries `description`s (3 Dec 2026), the example's own sentences: on the `waiting` state, its
  `NOBODY_STARTED` timer and its `START` transition (the machine's own is too long a line for the code block), with a chalk note "what it means, for humans" from the end
  of the waiting state's line. An inline chalk note's words wrap to stay inside the code block, clear of the braces.
- The playground's buttons sit on an oak plank right under the top bar (`PlaygroundControls.tsx`, 3 Dec 2026), with no
  paragraph of text over them (the plank was picked over a chalk tray along the bottom and a rail down the side): New order, Next
  move, Skip a wait, Clear finished, Start again, and a Keep it moving toggle (the next move every 2.5 seconds, stopping
  by itself after 2 minutes, in a hidden tab and on leaving the page). With an order open in the viewer it adds Remove this
  order and Skip its wait, reading the order from the viewer's hash (`openOrder.ts`, unit-tested) without touching the
  viewer. Each calls one of the tea example's playground mutations (`examples/tea/convex/playground.ts`) over HTTP and
  shows the sentence it answers in one `aria-live` line (quiet for screen readers while Keep it moving is on); a failed call, or a backend without those functions, says so and
  leaves every button usable. The buttons are little slates on the oak, the open order's two in a groove of their own,
  and the sentence is on a recessed slate at the plank's right end, as tall as a button with room for two lines, so it
  never changes the plank's height (drawn as nothing while empty, but kept in the page as the live region). Under
  1100px the sentence's slate is a row of its own under the buttons, drawn even while empty; under 720px the buttons are
  one row that swipes sideways, cut off at the screen's edge. The plank replaces the top bar's wooden rail (the bar keeps
  it when there's no backend), scrolls away with the page, and leaves the viewer's `--mv-top` alone. Buttons stay 44px
  tall down to 320px. The docs check keeps its effect on the shared
  shop net zero (one order placed, then removed), never presses Start again, and fakes the answers for Keep it moving and
  the failures.
- The Reference has Examples after Patterns (4 Dec 2026, from Mike's picked gallery sketch, cut to five): `/examples` is a
  card per example, two columns on a wide screen (the grid takes up to 240px of the open board to the right of the prose
  column), the Tea order across the top with its picture beside its words, one column under 640px. Each card is one link
  (the name's link stretched over the card); its picture is the real `Diagram` laid out at 960px and scaled to fit,
  drawn as the card nears the screen, `aria-hidden` and `inert`, so it has no hover cards and no Tab stops. Tags are
  plain labels, with no filter. Under the cards, one line names what else the repo's examples folder has. Each example
  has a page at `/examples/<id>`: a crumb, the title, the README's words, a live figure per machine (the `machine`
  kind of `Figure`, with the guide's figures' behaviour, vertical under 720px, a small `name, on table.field` heading
  where there's more than one, the hint on the first only), "What it shows" (the README's "It shows:" list, then the
  section's other paragraphs), "The rules" (each machine's `defineMachine` rules object, read with the TypeScript
  parser), and "Files" (the README's list, each linked to GitHub), then "See the code on GitHub". Which five is one
  list, `src/examples/scenarios.ts`; the pages are written by `scripts/examples.ts`, never by hand. GitHub links use
  the one base there (`convex/state-machines`, branch `main`), and a test checks each path exists in the repo.
- A loading intro (`src/intro/`, 4 Dec 2026, from Mike's two-taps sketch): the bare chalkboard covers the page, two board
  erasers (oak backs, dark felt, chalky faces, like the tray's) swing in and tap at 240ms with a small puff, bounce apart,
  and clap at 480ms, letting out a cloud of chalk dust; the erasers fly back out, and the page comes up behind the
  dust, fully there by 1110ms, the last of it gone by 1850ms. The screen stays as dark as the board throughout: nothing
  light ever lies over the whole of it, and the cloud is thin enough to see the board through (Mike found a white haze
  over the screen jarring). It only lies over the page (fixed,
  `aria-hidden`, no pointer events, nothing to Tab to), so the page is in the DOM from the start. On every load of the site
  (a first visit, a refresh, an address opened directly), never on moving between pages, which don't reload.
  None at all with reduced motion. Any press, key, wheel or touch ends it at once and still does its job. A tab opened
  in the background waits and plays when it's first seen; a missing canvas or an error ends it, and a hard stop at
  2.5s ends it whatever happens. The timeline is a pure function of time (`timeline.ts`, unit-tested); the cover is
  a plain element faded with opacity, the erasers moved with transforms, and the dust drawn on two canvases
  (soft puffs at half resolution, fine specks sharp). The docs check asks for no intro on every page it opens
  (`window.__skipIntro`, set in one place), and opens the intro's own checks with `introPage`.
- Step numbers (`1`..`6`) must stay visible beside guide titles at every viewport width
  (laptop, wide screen, and mobile menu).
- Frame the library from a late-2026 agent-first developer's perspective:
  - Coding agents write most of the app code now.
  - State machines force agents into rigid states and transitions (schema union + write
    guard + ESLint rules), catching whole classes of bugs without piles of extra tests.
  - Plain-data rules + plain-English descriptions let you understand your application at
    the statechart level (in PR diagrams and the live admin viewer) without digging down
    into syntax.
- Diagrams in the guide use the real viewer (`@viewer/Diagram`, `@viewer/Mini`) and
  `drawStateDiagram` on the tea example's real manifest (`examples/tea`, the order machine), isolated from saved
  viewer settings (`persist={false}`), switching to vertical on narrow screens.
- Preserve legacy `/#step-1..7`, `/#chapter-1..5`, `/example` and `/guide/diagrams` links via redirects.
- See `README.md` for narrow checks. Keep builds background-priority and Chromium at
  utility QoS.
