import { useState } from "preact/hooks";
import type { Presenter } from "../../shared/types";
import { adminApi } from "../shared/api";
import { Notice, move, useAction } from "./ui";

type Row = { key: string; id?: string; name: string };

const MAX_NAME = 80;
let nextKey = 0;
const toRows = (ps: Presenter[]): Row[] => ps.map((p) => ({ key: p.id, id: p.id, name: p.name }));

/** Ordered presenter list; the order is the lineup order on the show page. Saved with PUT /presenters. */
export function PresentersSection({ eventId, presenters, onSaved }: { eventId: string; presenters: Presenter[]; onSaved: () => Promise<void> }) {
  const [rows, setRows] = useState<Row[]>(() => toRows(presenters));
  const [saved, setSaved] = useState<Row[]>(() => toRows(presenters));
  const [newName, setNewName] = useState("");
  const save = useAction();

  const dirty = JSON.stringify(rows.map(({ id, name }) => [id, name])) !== JSON.stringify(saved.map(({ id, name }) => [id, name]));

  function add(e: Event) {
    e.preventDefault();
    const n = newName.trim();
    if (!n) return;
    setRows([...rows, { key: `new-${nextKey++}`, name: n.slice(0, MAX_NAME) }]);
    setNewName("");
  }

  function remove(i: number) {
    const row = rows[i];
    if (row.id && !window.confirm(`Remove ${row.name}? Any title assigned to them goes back to the pool when you save.`)) return;
    setRows(rows.filter((_, j) => j !== i));
  }

  function onSave() {
    const list = rows.map((r) => ({ ...r, name: r.name.trim() }));
    if (list.some((r) => !r.name)) return save.setMsg({ kind: "error", text: "Presenter names can't be empty." });
    void save.run(async () => {
      const result = await adminApi.savePresenters(eventId, list.map((r) => (r.id ? { id: r.id, name: r.name } : { name: r.name })));
      setRows(toRows(result));
      setSaved(toRows(result));
      await onSaved();
      return "Saved.";
    });
  }

  return (
    <section class="card">
      <h2>Presenters <span class="muted small">({rows.length}) - lineup order</span></h2>
      {rows.length === 0 && <p class="muted">No presenters yet.</p>}
      <ol class="presenters">
        {rows.map((r, i) => (
          <li key={r.key}>
            <input
              value={r.name}
              maxLength={MAX_NAME}
              aria-label={`Presenter ${i + 1} name`}
              onInput={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, name: e.currentTarget.value } : x)))}
            />
            <button type="button" class="icon" aria-label="Move up" title="Move up" disabled={i === 0} onClick={() => setRows(move(rows, i, i - 1))}>↑</button>
            <button type="button" class="icon" aria-label="Move down" title="Move down" disabled={i === rows.length - 1} onClick={() => setRows(move(rows, i, i + 1))}>↓</button>
            <button type="button" class="icon danger" aria-label={`Remove ${r.name}`} title="Remove" onClick={() => remove(i)}>×</button>
          </li>
        ))}
      </ol>
      <form class="row" onSubmit={add}>
        <input class="grow" placeholder="Presenter name" aria-label="New presenter name" value={newName} maxLength={MAX_NAME} onInput={(e) => setNewName(e.currentTarget.value)} />
        <button>Add presenter</button>
      </form>
      <div class="save-row">
        <button class="primary" disabled={save.busy || !dirty} onClick={onSave}>{save.busy ? "Saving..." : "Save presenters"}</button>
        {dirty && <span class="muted small">Unsaved changes</span>}
        <Notice msg={save.msg} />
      </div>
    </section>
  );
}
