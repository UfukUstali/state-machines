# State-machines docs

Mike reverted from the dark Convex Explained chapter reader (C) back to traditional
step-by-step light docs on 30 November 2026.

- Keep the light cream traditional two-column docs layout (`Guide` 1..7 + `Reference`
  in the left sidebar, focused single page on the right, Previous/Next links at the bottom).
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
  `stateDiagram` on the Let's Build It example's real manifests, isolated from saved
  viewer settings (`persist={false}`), switching to vertical on narrow screens.
- Preserve legacy `/#step-1..7`, `/#chapter-1..5`, and `/example` links via redirects.
- See `README.md` for narrow checks. Keep builds background-priority and Chromium at
  utility QoS.
