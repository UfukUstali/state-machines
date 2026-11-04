# 5a. Spotlight

The Sandbox, lit like a stage. Each machine keeps its full ELK layout, so you learn its shape, but it's drawn as a ghost (about 20% ink, no edge labels). Full strength goes only where the token is.

**At rest**

- Lit: the token's state, its next moves with event and sender (`BUILD owner`, `◷ 20s`, `↗ version`), and the step that brought it here (warm).
- Refused moves get a dashed ring. Hover one to see why.
- One step further out shows faintly. Other rows' states show at mid strength.
- A faint warm line traces every step the row has taken.
- The light fades across as the token moves.

**Hover**

- A state: arrows in (blue) and out (ink), plus a dotted, numbered route from the token. The route comes from `findPath`, so guards and links count, and it can cross machines (project `ready`: 1 `BUILD`, 2 the version's `SUCCEEDED`). Click and the token walks it.
- An edge: a card showing who sends it, its guards (live), its effect, and what it sends or creates.
- Hold ⌥ to see everything.

**Fog** (the cloud button, or `&fog`) hides states you haven't reached. One step away fades in; two steps away is a blank silhouette. Off by default: you need the shape to read a machine. Fog is for the video.

**Rough**

- Only one row per machine gets the spotlight.
- On a two-event edge, the label names the sender of the event a drop would send.
- In fog, a hover route can pass through hidden states.
