# State-machines docs

Mike picked the **Convex Explained chapter** direction (C) on 25 November 2026.
The cream short-lessons direction (A) and app-first direction (B) were passed
over; do not propose either again as new.

- Keep the warm dark chapter reader, centered prose and inline experiments.
  Convex Explained's design guide is at
  `~/dev/convex/convex-explained/docs/design/STYLE_GUIDE.md`.
- Show one chapter at a time. The chapter picker includes its number at every
  viewport width. Back/Next and browser history must work.
- Introduce one idea before adding code. Keep the relevant code fragment beside
  its instrument; full setup and linked machines live in the full example.
- Local experiments say they are previews. The last chapter uses the existing
  made-up-data Convex playground. Do not imply local simulations are the runtime.
- A changed rule must update both the diagram and the accepted event. Invalid
  edits keep the last valid rule and show the reason beside the input.
- Inspect desktop and phone screenshots. Mobile graphs go vertical; they must
  remain readable. Check reset during a timer, chapter changes during a timer,
  and quick repeated clicks on the live send control.
- See README.md for narrow checks. A docs change does not need the library's
  full test suite. Keep builds background-priority and Chromium at utility QoS.
