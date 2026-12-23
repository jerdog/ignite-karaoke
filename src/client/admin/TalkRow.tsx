import { useEffect, useState } from "preact/hooks";
import type { EventRecord, Presenter, TalkWithDecks } from "../../shared/types";
import { adminApi } from "../shared/api";
import { DeckPreview } from "./DeckPreview";
import { Notice, TermsEditor, cleanTerms, talkProblem, useAction, MAX_TITLE_LEN } from "./ui";

const SOURCE_LABEL = { ai: "AI", backup: "backup pool", manual: "manual" } as const;

/** One talk: title + ordered terms (explicit Save), presenter assignment (applies on change), delete, deck. */
export function TalkRow({ event, unsplashUrl, talk, talks, presenters, reload }: {
  event: EventRecord; unsplashUrl: string; talk: TalkWithDecks; talks: TalkWithDecks[]; presenters: Presenter[]; reload: () => Promise<void>;
}) {
  const [title, setTitle] = useState(talk.title);
  const [terms, setTerms] = useState<string[]>(talk.searchTerms);
  const [saved, setSaved] = useState({ title: talk.title, terms: talk.searchTerms });
  const [assigned, setAssigned] = useState<string | null>(talk.presenterId);
  const edit = useAction();
  const assign = useAction();

  // Presenter saves or deletions elsewhere can change the assignment underneath us.
  useEffect(() => setAssigned(talk.presenterId), [talk.presenterId]);

  const dirty = title !== saved.title || JSON.stringify(terms) !== JSON.stringify(saved.terms);
  const takenBy = new Map(talks.filter((t) => t.id !== talk.id && t.presenterId).map((t) => [t.presenterId as string, t.title]));
  const options = presenters.filter((p) => !takenBy.has(p.id) || p.id === assigned);

  function onSave() {
    const problem = talkProblem(title, terms);
    if (problem) return edit.setMsg({ kind: "error", text: problem });
    void edit.run(async () => {
      const t = await adminApi.updateTalk(event.id, talk.id, { title: title.trim(), searchTerms: cleanTerms(terms) });
      setTitle(t.title);
      setTerms(t.searchTerms);
      setSaved({ title: t.title, terms: t.searchTerms });
      return "Saved.";
    });
  }

  function onAssign(value: string) {
    const presenterId = value || null;
    const previous = assigned;
    setAssigned(presenterId);
    void assign.run(async () => {
      try {
        await adminApi.updateTalk(event.id, talk.id, { presenterId });
      } catch (e) {
        setAssigned(previous);
        // A 409 means our view is stale (e.g. a title was drawn at launch); refresh so the options are right.
        void reload();
        throw e;
      }
      await reload();
      const who = presenters.find((p) => p.id === presenterId);
      return who ? `Assigned to ${who.name}.` : "Back in the draw pool.";
    });
  }

  function onDelete() {
    if (!window.confirm(`Delete "${saved.title}"?`)) return;
    void edit.run(async () => {
      await adminApi.deleteTalk(event.id, talk.id);
      await reload();
    });
  }

  return (
    <li class="talk">
      <div class="talk-head">
        <input class="title-input grow" value={title} maxLength={MAX_TITLE_LEN} aria-label="Talk title" onInput={(e) => setTitle(e.currentTarget.value)} />
        <span class="tag">{SOURCE_LABEL[talk.source]}</span>
      </div>
      <TermsEditor terms={terms} label={talk.title} onChange={setTerms} />
      <div class="row wrap">
        <button class="primary" disabled={edit.busy || !dirty} onClick={onSave}>Save</button>
        {dirty && <span class="muted small">Unsaved changes</span>}
        <label class="inline">Presenter
          <select value={assigned ?? ""} disabled={assign.busy} onChange={(e) => onAssign(e.currentTarget.value)}>
            <option value="">Draw at launch</option>
            {options.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <span class="spacer" />
        <button class="danger" disabled={edit.busy} onClick={onDelete}>Delete</button>
      </div>
      <Notice msg={edit.msg} />
      <Notice msg={assign.msg} />
      <DeckPreview event={event} unsplashUrl={unsplashUrl} talk={talk} reload={reload} />
    </li>
  );
}
