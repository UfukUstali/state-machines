// Not a design: the simulated world as plain tables, for checking the data
// the other directions draw, plus a one-line Dragology check.
import { useMemo, useState } from "react";
import { DraggableRenderer, translate, type Draggable } from "dragology";
import { createWorld, inspect, send } from "../../model/world";
import type { Scenario } from "../../model/types";


const knob: Draggable<{ on: boolean }> = ({ state, d }) => (
  <g transform={translate(10, 10)}>
    <rect width={60} height={30} rx={15} fill={state.on ? "#78716c" : "#e7e5e4"} />
    <circle id="knob" transform={translate(state.on ? 45 : 15, 15)} r={12} fill="#fff" dragologyOnDrag={() => d.between([{ on: false }, { on: true }])} />
  </g>
);

export default function RawData({ scenario }: { scenario: Scenario }) {
  const [world, setWorld] = useState(() => createWorld(scenario));
  const rows = useMemo(() => Object.values(world.rows).sort((a, b) => a.table.localeCompare(b.table) || a.createdAt - b.createdAt), [world]);
  return (
    <div style={{ padding: 16, fontSize: 12 }}>
      <DraggableRenderer draggable={knob} initialState={{ on: false }} width={90} height={50} />
      <table style={{ borderCollapse: "collapse" }}>
        <tbody>
          {rows.map((r) => (
            <tr key={r._id} style={{ borderBottom: "1px solid #eee", verticalAlign: "top" }}>
              <td style={{ padding: 4, color: "#888" }}>{r.table}</td>
              <td style={{ padding: 4 }}>{r.name}</td>
              <td style={{ padding: 4, color: "#888" }}>{r.parentId ? world.rows[r.parentId]?.name : ""}</td>
              <td style={{ padding: 4 }}>
                {Object.entries(r.states).map(([m, s]) => (
                  <div key={m}>
                    <b>{m}</b>: {s.kind}{" "}
                    {inspect(world, r._id, m).map((o) => (
                      <button key={o.event} disabled={!o.allowed} title={o.reason} onClick={() => setWorld(send(world, r._id, m, o.event).world)} style={{ fontSize: 11, marginRight: 2 }}>
                        {o.event}
                      </button>
                    ))}
                  </div>
                ))}
              </td>
              <td style={{ padding: 4, color: "#888" }}>{r.history.length} steps</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
