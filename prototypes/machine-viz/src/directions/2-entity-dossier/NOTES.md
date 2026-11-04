# Entity dossier

**The idea.** You browse the app by the things you'd name, not by code. The index lists the root entities. Each row shows a tiny line per machine plus chips for its children, so the odd one out stands out. System tables sit in a strip at the top. Click through, with breadcrumbs, as deep as the data goes. An entity's page draws each machine as a metro line, with its parent compact above and its children as compact, clickable lines below.

**The line.** It's laid out from the manifest alone. The longest path to the first declared final state runs straight, detours that come back go above it and other endings go below, so the shape means something. History sits on the line: coloured track for where it's been, a time at each station, a cross for a refused attempt, and a dot in another machine's colour where a link moved it. Events that keep a row where it is are teardrop loops. A timer is a ring that fills up, and the clock can play or jump to the next timer.

**The drag.** Each drop target is the real `send` result for an event `inspect` allows. While you hover, the rest of the page already shows the effects: linked tokens move, with dashed links to them. Refused stations show the guard's reason, and link-only events say which machine sends them. Dropping opens a confirm with the event, its payload fields and everything else it will move.

**Rough.** Crowded on big machines (kyc), back arcs can cross labels, compact lines skip back arcs, and the index chips are small.

**Next.** An elk layout with label collision checks, an "odd one out" filter, a history scrubber, and an animated drill-down from a compact line to the full one.

**Worked around.** Ids from `Math.random` are re-keyed by `stableIds()`. Overdue timers are re-timed, so the ring measures `after`. In Dragology, nested ids inside a z-indexed layer hung the page.
