# 1. Entity board

**The idea.** The app's entities are the tabs. System tables (jobs, deliveries) are a live pill pinned top right. An entity with a machine is a board: a column per state in manifest order, final states narrow on the right and marked ◉. An entity with no machine (kids, customers) gets one card per row, listing its children's states. Clicking opens the drill-down: each machine's state, what it can do next and why not, children, history.

**Dragging.** Targets come from `inspect`, and each allowed event is dry-run with `send`, so a card lands where it really would, links included (cancelling a payment lands on *voided × cancelled*). Allowed cells turn blue. Refused and link-only cells are dashed, and the guard's reason rides under the held card. A drop opens a confirm naming the event, its payload fields and the sender. Nothing is sent until you confirm. Then moved cards glow briefly and a quiet toast lists the knock-on moves.

**Several machines on a row.** A matrix: the two biggest machines are the axes (swappable), and any third is text on the card. Stacked boards would show each row twice. Combinations the rules never reach (found by a guard-free walk) are left blank.

**Timers.** A small clock face fills as the due time nears and turns amber at the end. A parent shows its child's timer. The clock can run live or step forward.

**Rough.** Text widths are guessed, and nearly empty columns still fill the screen. The kid panel is thin. No keyboard dragging.

**Next.** Filter by parent, collapse empty columns, show a state's arrows on hover.

**Model.** `createWorld` re-times overdue timers to fire within 15 seconds, so I measure `after` timers against their own length. `advance` returns no `moved`, so I diff the worlds.
