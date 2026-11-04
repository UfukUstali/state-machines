// The drill-down: one entity, every machine it's part of with its current
// state, what it can do next (and why not), its children, and its history.
import { useState } from "react";
import { childrenOf, entityType, inspect, isLinkEvent, machinesOn, parentOf, stateOf } from "../../model/world";
import type { Option, Row, World } from "../../model/types";
import { enteredAt, human, lower, nextTimer, primaryMachine, shortAgo } from "./lib";
import { Info, Confirm, MiniRing } from "./ui";

type Props = {
  world: World;
  row: Row;
  onClose: () => void;
  onOpen: (rowId: string) => void;
  onSend: (rowId: string, option: Option, payload: Record<string, string | number>) => void;
};

export function Panel({ world, row, onClose, onOpen, onSend }: Props) {
  const type = entityType(world, row.table);
  const parent = parentOf(world, row);
  const machines = machinesOn(world, row.table);
  const childTypes = world.scenario.entities.filter((e) => e.parent === row.table);
  const [open, setOpen] = useState<string | null>(null);
  const many = machines.length > 1;

  return (
    <aside className="eb-panel">
      <header className="eb-panel-head">
        <div>
          <h2>{row.name}</h2>
          <div className="eb-sub">
            {type?.singular}
            {parent && (
              <>
                {" of "}
                <button className="eb-link" onClick={() => onOpen(parent._id)}>
                  {parent.name}
                </button>
              </>
            )}
          </div>
        </div>
        <button className="eb-icon" onClick={onClose} aria-label="Close">
          <svg width="14" height="14" viewBox="0 0 14 14">
            <path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
          </svg>
        </button>
      </header>

      {machines.map((m) => {
        const s = row.states[m.name];
        if (!s) return null;
        const final = stateOf(m, s.kind)?.final;
        const opts = inspect(world, row._id, m.name);
        const mine = opts.filter((o) => !isLinkEvent(world, m, o.event));
        const linked = opts.filter((o) => isLinkEvent(world, m, o.event));
        const timer = nextTimer(world, row, [m.name]);
        const fields = Object.entries(s.data);
        return (
          <section className="eb-machine" key={m.name}>
            <div className="eb-machine-name">
              {human(m.name)}
              <Info>
                <code>{m.table}.{m.field}</code>, run by the <b>{m.name}</b> machine. {m.states.length} states, {m.states.filter((x) => x.final).length} final.
              </Info>
            </div>
            <div className="eb-state">
              {final && <span className="eb-final-mark" title="Final: nothing more can happen" />}
              <span className="eb-state-name">{lower(s.kind)}</span>
              <span className="eb-since">{shortAgo(world.now - enteredAt(row, m.name))}</span>
            </div>
            {fields.length > 0 && (
              <dl className="eb-fields">
                {fields.map(([k, v]) => (
                  <div key={k}>
                    <dt>{lower(k)}</dt>
                    <dd>{typeof v === "number" && v > 1e12 ? shortWhen(world, v) : String(v)}</dd>
                  </div>
                ))}
              </dl>
            )}
            {timer && (
              <div className="eb-timer">
                <MiniRing progress={timer.progress} overdue={timer.dueAt <= world.now} />
                {human(timer.event)} {timer.dueAt > world.now ? `in ${shortAgo(timer.dueAt - world.now)}` : "now"}
              </div>
            )}
            {!final && (mine.length > 0 || linked.length > 0) && (
              <ul className="eb-options">
                {mine.map((o) => {
                  const k = `${m.name}:${o.event}`;
                  return (
                    <li key={k} className={o.allowed ? "" : "refused"}>
                      {o.allowed ? (
                        <button className="eb-option" onClick={() => setOpen(open === k ? null : k)}>
                          <span>{human(o.event)}</span>
                          <span className="eb-to">{o.to ? `→ ${lower(o.to)}` : "stays"}</span>
                          <span className="eb-by">{o.by}</span>
                        </button>
                      ) : (
                        <div className="eb-option off">
                          <span>{human(o.event)}</span>
                          <span className="eb-to">{o.to ? `→ ${lower(o.to)}` : ""}</span>
                          <span className="eb-why">{o.reason}</span>
                        </div>
                      )}
                      {open === k && (
                        <Confirm
                          option={o}
                          rowName={row.name}
                          world={world}
                          onCancel={() => setOpen(null)}
                          onSend={(payload) => {
                            setOpen(null);
                            onSend(row._id, o, payload);
                          }}
                        />
                      )}
                    </li>
                  );
                })}
                {linked.length > 0 && (
                  <li className="eb-linked">
                    Moved by its {[...new Set(linked.map((o) => lower(o.by)))].join(", ")}
                    <Info>
                      {linked.map((o) => (
                        <div key={o.event}>
                          {human(o.event)} {o.to ? `→ ${lower(o.to)}` : ""}
                        </div>
                      ))}
                    </Info>
                  </li>
                )}
              </ul>
            )}
          </section>
        );
      })}

      {childTypes.map((ct) => {
        const kids = childrenOf(world, row._id, ct.table);
        if (!kids.length) return null;
        const pm = primaryMachine(world, ct.table);
        return (
          <section className="eb-children" key={ct.table}>
            <h3>
              {ct.plural} <span className="eb-count">{kids.length}</span>
            </h3>
            <ul>
              {[...kids].reverse().map((k) => {
                const s = pm && k.states[pm.name];
                const final = pm && s && stateOf(pm, s.kind)?.final;
                const t = nextTimer(world, k);
                return (
                  <li key={k._id}>
                    <button onClick={() => onOpen(k._id)}>
                      <span className="eb-child-name">{k.name}</span>
                      {t && <MiniRing progress={t.progress} overdue={t.dueAt <= world.now} />}
                      <span className={final ? "eb-child-state final" : "eb-child-state"}>{s ? lower(s.kind) : ""}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}

      {row.history.length > 0 && (
        <section className="eb-history">
          <h3>History</h3>
          <ol>
            {[...row.history].reverse().slice(0, 24).map((h, i) => (
              <li key={i} className={h.refused ? "refused" : ""}>
                <span className="eb-when">{shortAgo(world.now - h.at)}</span>
                <div>
                  <div>
                    {h.refused ? (
                      <>
                        {human(h.event)} <span className="eb-muted">refused</span>
                      </>
                    ) : h.from === "start" ? (
                      <>Born {lower(h.to)}</>
                    ) : h.from === h.to ? (
                      <>
                        {human(h.event)} <span className="eb-muted">stayed {lower(h.to)}</span>
                      </>
                    ) : (
                      <>
                        {lower(h.from)} → <b>{lower(h.to)}</b>
                      </>
                    )}
                  </div>
                  <div className="eb-muted small">
                    {h.refused ? h.refused : [h.from !== "start" && h.from !== h.to ? human(h.event) : null, many ? lower(h.machine) : null, h.via ? `from ${lower(h.via.machine)}` : h.by].filter(Boolean).join(" · ")}
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </aside>
  );
}

function shortWhen(world: World, at: number) {
  return at > world.now ? `in ${shortAgo(at - world.now)}` : `${shortAgo(world.now - at)} ago`;
}
