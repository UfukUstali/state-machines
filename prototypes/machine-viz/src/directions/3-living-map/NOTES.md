# Living map

**The idea.** The diagram is the dashboard. Each entity type is a card holding its machines' state graphs (ELK, left to right), and every real row is a dot in its current state. System entity on top, parents above children.

**Decisions**
- **Calm until you look.** Event names show on hover. Links start as one dashed connector per machine pair. Hovering a state, or focusing an entity, swaps in the exact state-to-state links.
- **Focus in place.** Click a dot, or search. The map frames that entity's family and dims everything else. Its path is traced in orange, its parent and children get rings, and the links that moved it light up.
- **Drag = send.** Dragology `closest` over one `dropTarget` per state `inspect` allows. Each candidate is the world after a real `send`, so rows that links move also move in the preview. Refused states say why. A small confirm asks for the payload.
- **Readable at any size.** Regions fold to a population bar. On load, the quietest ones fold until the map fits at a readable zoom. Far out, nodes show counts.
- **Time.** A Dragology `vary` scrubber over a step histogram, measured mostly in steps so quiet days stay short. ⏭ fires the next timer and the clock button moves an hour on. Rows that moved pulse.

**Rough.** In focus mode, link curves cross through nodes. The dot you're dragging looks the same as the rest. When two events lead to the same state, you can only drop with the first one.

**Model notes.** `via` doesn't record which state the sender was in, so I find the sender's step by its timestamp. Children made during a preview get new ids when you confirm, so the confirm sends the event again.

**Next.** Route links around cards, let you pick between events that share a target.
