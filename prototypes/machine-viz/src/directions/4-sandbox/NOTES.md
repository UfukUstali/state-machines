# 4. Sandbox

A playground for one entity's lifecycle. Pick an entity, and a fresh row appears as a token in each of its machines, with its children's machines alongside. You play every role, the server and the clock.

**Decisions**

- **Drop on states, not events.** That matches how people think ("make it ready"). Mid-drag, Dragology previews the whole consequence: hover `building` and the version token is already emerging in its own diagram.
- **Refusals resist.** Refused states are drop targets too, so you can aim at them and read why: a guard's message, "Only version sends BUILD_SUCCEEDED", or "fires on its timer". Then the token springs back (`elastic-out`). The link-only refusal teaches you to drag the version instead.
- **Guards are switches.** Flipping one turns its target red at once. Aiming at a refusal lights up the guard responsible.
- **Time is a lever** (`d.vary`). Each pending timer gets an even share of the track, so 20 seconds and 14 days both have room. Timers fire live as you pass them, and dragging back un-fires them. A violet fuse burns around each token.
- **The tape branches.** Click any step (or ⌘Z) and your next move forks from there.
- **Click a state** and the token finds its own way there, across machines.
- The static drawing is plain SVG under Dragology's canvas, so Dragology only tracks what moves.

**Rough**

- When several events lead to one state, the drop takes the first allowed one.
- You can't flip a guard mid-drag: the spec is fixed when the drag starts.
- Guards are simulated, so a match can start with its players still `joined`. That's true to the rules, but surprising.

**Next:** guard keys mid-drag, payload fields on drop, and a shareable branch link for the article.
