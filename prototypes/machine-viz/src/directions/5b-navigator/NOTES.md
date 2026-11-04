# 5b. Navigator

Each machine is a lane laid out around its token, not a fixed graph: the current state large in the middle, the next steps fanned out to the right (labelled with the event and who sends it), the last two steps trailing off left, and the whole machine folded into a corner map.

**Interaction**

- **Drag the token onto a next step, or click it.** The aimed lane holds still under the pointer while the rest previews: the version lane lights up and its token emerges. On drop the picture slides: the target grows into the middle, the old middle shrinks into the trail, the new next steps come out of it.
- **Rest the pointer on a step** to see one further: its next states and their events, small, to the right.
- **Refused steps are dashed and grey.** Hover for the reason; drop there anyway and it springs back.
- **One event, several outcomes** (kyc's `LIFT` returns wherever you came from): only the outcome it would take now gets a slot; the rest sit beside it as small chips.
- **Corner map:** hover for the whole shape with names. Click a state and the token walks there.
- Guards, time lever and tape kept from 4-sandbox.

**Rough**

- Only the newest child row gets a lane (v2 replaces v1).
- Trail labels that don't fit are dropped.
- Hover goes through Dragology state, so it costs a re-render.
