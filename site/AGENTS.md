# State-machines docs

Mike reverted from the dark Convex Explained chapter reader (C) back to traditional
step-by-step docs on 30 November 2026, then picked a chalkboard look for them the same
day (over whiteboard, a light editorial notebook and blueprint).

- Keep the traditional two-column docs layout (`Guide` 1..7 + `Reference` in the left
  sidebar, focused single page on the right, Previous/Next links at the bottom).
- The look is a classic classroom green chalkboard (`src/site.css`, `src/Chalk.tsx`,
  `src/chalk/*.{svg,jpg}`), picked on 1 Dec 2026 over lecture-hall black slate and a
  studio board with pinned cream paper sheets: rich hunter-green slate with felt-eraser
  chalk clouds around the edges and a damp-wiped deeper emerald reading lane behind the
  prose for crisp text contrast, inside a beveled oak wood frame on a dark studio wall,
  hand-printed `Shantell Sans` chalk headings, chalk-scribble number badges with dark
  numerals, an oak chalk tray bottom rail, real-pixel `<ChalkFrame>` outlines on code
  and figures, chalk underlines (`<Mark>`), margin notes (`<Note>`), pink crosses on
  refusal lists (`<Refusals>`), copy buttons on code, and a chalk Shiki theme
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
- Diagram figures (`overview`, `states`, `rules`, `descriptions`) have a chalk resize grip in their bottom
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
- Page 5's figure is `PlayBoard.tsx`: the tea order's moves out of `waiting` (Add sugar,
  Start, Cancel, and the 2 minute NOBODY_STARTED timer, both of whose arrows end in
  `refunded`), built from the real manifest (events, guard reason, timer and its duration,
  refusal messages), that you can poke. The sugar limit is the example's own `MAX_SUGARS`,
  which `scripts/manifests.ts` writes to `src/data/tea-limits.json`. The timer counts the
  real 2 minutes down as m:ss, and a chalk "skip ahead" control (or the timer's own label)
  fires it at once. Keep it reading the manifest rather than hard-coding the rules.
- Step numbers (`1`..`7`) must stay visible beside guide titles at every viewport width
  (laptop, wide screen, and mobile menu).
- Frame the library from a late-2026 agent-first developer's perspective:
  - Coding agents write most of the app code now.
  - State machines force agents into rigid states and transitions (schema union + write
    guard + ESLint rules), catching whole classes of bugs without piles of extra tests.
  - Plain-data rules + plain-English descriptions let you understand your application at
    the statechart level (in PR diagrams and the live admin viewer) without digging down
    into syntax.
- Diagrams in the guide use the real viewer (`@viewer/Diagram`, `@viewer/Mini`) and
  `stateDiagram` on the tea example's real manifest (`examples/tea`, the order machine), isolated from saved
  viewer settings (`persist={false}`), switching to vertical on narrow screens.
- Preserve legacy `/#step-1..7`, `/#chapter-1..5`, and `/example` links via redirects.
- See `README.md` for narrow checks. Keep builds background-priority and Chromium at
  utility QoS.
