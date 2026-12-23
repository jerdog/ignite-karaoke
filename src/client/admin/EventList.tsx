import { useEffect, useState } from "preact/hooks";
import type { EventRecord } from "../../shared/types";
import { adminApi } from "../shared/api";
import { Notice, useAction } from "./ui";

export function EventList() {
  const [events, setEvents] = useState<EventRecord[] | null>(null);
  const [name, setName] = useState("");
  const list = useAction();
  const create = useAction();

  const refresh = () => list.run(async () => setEvents(await adminApi.listEvents()));
  useEffect(() => {
    void refresh();
  }, []);

  function onCreate(e: Event) {
    e.preventDefault();
    const n = name.trim();
    if (!n) return create.setMsg({ kind: "error", text: "Give the event a name." });
    void create.run(async () => {
      const ev = await adminApi.createEvent(n);
      location.hash = `#/events/${encodeURIComponent(ev.id)}`;
    });
  }

  function onDelete(ev: EventRecord) {
    if (!window.confirm(`Delete "${ev.name}"? Its presenters, talks and photos are removed too.`)) return;
    void list.run(async () => {
      await adminApi.deleteEvent(ev.id);
      setEvents(await adminApi.listEvents());
      return `Deleted "${ev.name}".`;
    });
  }

  return (
    <>
      <section class="card">
        <h1>Events</h1>
        <form class="row" onSubmit={onCreate}>
          <label class="grow">
            <span class="sr-only">New event name</span>
            <input placeholder="New event name, e.g. DevOpsDays 2027" value={name} maxLength={100} onInput={(e) => setName(e.currentTarget.value)} />
          </label>
          <button class="primary" disabled={create.busy}>{create.busy ? "Creating..." : "Create event"}</button>
        </form>
        <Notice msg={create.msg} />
      </section>

      <section class="card">
        <Notice msg={list.msg} />
        {events === null ? (
          list.msg?.kind === "error" ? <button onClick={refresh}>Retry</button> : <p class="muted">Loading...</p>
        ) : events.length === 0 ? (
          <p class="muted">No events yet. Create one above.</p>
        ) : (
          <ul class="event-list">
            {events.map((ev) => (
              <li key={ev.id}>
                <a class="event-name" href={`#/events/${encodeURIComponent(ev.id)}`}>{ev.name}</a>
                <span class="muted small">{ev.slideCount} slides × {ev.delaySeconds}s · {ev.mode === "live" ? "live" : "pre-fetched"}</span>
                <span class="actions">
                  <a class="button" href={`#/events/${encodeURIComponent(ev.id)}`}>Edit</a>
                  <a class="button" href={`/show/${encodeURIComponent(ev.id)}`} target="_blank" rel="noopener">Open show ↗</a>
                  <button class="danger" disabled={list.busy} onClick={() => onDelete(ev)}>Delete</button>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
