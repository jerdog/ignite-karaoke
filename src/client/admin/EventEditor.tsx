import { useEffect, useState } from "preact/hooks";
import type { EventDetail } from "../../shared/types";
import { adminApi } from "../shared/api";
import { PresentersSection } from "./PresentersSection";
import { SettingsSection } from "./SettingsSection";
import { TalksPanel } from "./TalksPanel";
import { errText } from "./ui";

/** One screen per event: settings, presenters, talks (with decks). */
export function EventEditor({ id }: { id: string }) {
  const [detail, setDetail] = useState<EventDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  async function reload() {
    try {
      setDetail(await adminApi.getEvent(id));
      setLoadError(null);
    } catch (e) {
      setLoadError(errText(e));
    }
  }

  useEffect(() => {
    void reload();
  }, [id]);

  if (!detail) {
    return (
      <section class="card">
        <p><a href="#/">← All events</a></p>
        {loadError ? (
          <>
            <p class="notice error" role="alert">Couldn't load this event: {loadError}</p>
            <button onClick={reload}>Retry</button>
          </>
        ) : (
          <p class="muted">Loading...</p>
        )}
      </section>
    );
  }

  const { event } = detail;
  return (
    <>
      <div class="editor-head">
        <a href="#/">← All events</a>
        <h1>{event.name}</h1>
        <a class="button primary" href={`/show/${encodeURIComponent(event.id)}`} target="_blank" rel="noopener">Open show ↗</a>
      </div>
      {loadError && <p class="notice error" role="alert">Couldn't refresh: {loadError}</p>}
      <SettingsSection detail={detail} onSaved={(ev) => setDetail((d) => (d ? { ...d, event: ev } : d))} onLogoChanged={reload} />
      <PresentersSection eventId={event.id} presenters={detail.presenters} onSaved={reload} />
      <TalksPanel detail={detail} reload={reload} />
    </>
  );
}
