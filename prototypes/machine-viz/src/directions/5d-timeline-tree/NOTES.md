# 5D. Timeline tree

A row's life as a git graph: time runs left to right, each column is a step, each machine a lane. The trail shows what happened (state above each dot, event below). The only future drawn is one step ahead, as stubs fanning out of each token, so the 27-transition `kyc` machine shows nine stubs, never 27 arrows.

**Disclosure**

- Stubs stay faint until you point at their lane; the lane that just moved starts lit. Refusals are dotted and stop at a wall.
- The whole machine appears only on hover: a small map beside the dot, stub or token, with that state lit and its ways in and out darker.
- Long trails squeeze old columns; their labels hide.
- Finished siblings share one row, so ten builds make one `version` row.

**Interaction**

- Drag a token onto a stub. Mid-drag the trail grows and linked lanes move.
- Aim at a refusal: a bubble says why. If another machine sends that event, its stub lights up.
- Click an earlier dot to rewind. Your next move forks, and the old future hangs off as a faint chip you can click to return to.
- Pull the violet knob to let time pass: timer stubs fill and fire.

**Rough**

- Columns are steps, not clock time; the ruler only marks where the clock moved.
- Lanes resize to their fan after a drop, so rows can shift.
