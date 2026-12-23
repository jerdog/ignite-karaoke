import { useState } from "preact/hooks";
import type { EventDetail, TalkSource } from "../../shared/types";
import { adminApi, type GenerateResult } from "../shared/api";
import { PROVIDER_LABELS } from "./SettingsSection";
import { TalkRow } from "./TalkRow";
import { Notice, TermsEditor, cleanTerms, talkProblem, useAction, MAX_TITLE_LEN } from "./ui";

interface Suggestion { key: number; keep: boolean; title: string; searchTerms: string[] }
let nextKey = 0;

export function TalksPanel({ detail, reload }: { detail: EventDetail; reload: () => Promise<void> }) {
  const { event, talks, presenters } = detail;
  const [count, setCount] = useState("5");
  const [batch, setBatch] = useState<{ source: GenerateResult["source"]; warning?: string; items: Suggestion[] } | null>(null);
  const [manualTitle, setManualTitle] = useState("");
  const [manualTerms, setManualTerms] = useState<string[]>([""]);
  const gen = useAction();
  const keep = useAction();
  const manual = useAction();

  function generate(e: Event) {
    e.preventDefault();
    const n = Number(count);
    if (!Number.isInteger(n) || n < 1 || n > 30) return gen.setMsg({ kind: "error", text: "Generate between 1 and 30 titles." });
    void gen.run(async () => {
      const r = await adminApi.suggest(event.id, n);
      setBatch({
        source: r.source,
        warning: r.warning,
        items: r.suggestions.map((s) => ({ key: nextKey++, keep: true, title: s.title, searchTerms: [...s.searchTerms] })),
      });
      keep.setMsg(null);
      if (r.suggestions.length === 0) return "No new titles available; add one manually below.";
    });
  }

  const patchItem = (key: number, patch: Partial<Suggestion>) =>
    setBatch((b) => (b ? { ...b, items: b.items.map((s) => (s.key === key ? { ...s, ...patch } : s)) } : b));

  function saveKept() {
    if (!batch) return;
    const kept = batch.items.filter((s) => s.keep);
    if (kept.length === 0) return keep.setMsg({ kind: "error", text: "Tick at least one title to keep." });
    for (const s of kept) {
      const problem = talkProblem(s.title, s.searchTerms);
      if (problem) return keep.setMsg({ kind: "error", text: `"${s.title || "(untitled)"}": ${problem}` });
    }
    const source: TalkSource = batch.source === "backup" ? "backup" : "ai";
    void keep.run(async () => {
      let n = 0;
      try {
        for (const s of kept) {
          await adminApi.createTalk(event.id, { title: s.title.trim(), searchTerms: cleanTerms(s.searchTerms), source });
          n++;
          // Drop each one as it lands so a mid-batch failure never double-saves on retry.
          setBatch((b) => (b ? { ...b, items: b.items.filter((x) => x.key !== s.key) } : b));
        }
      } finally {
        if (n > 0) await reload();
      }
      setBatch(null);
      return `Saved ${n} title${n === 1 ? "" : "s"}.`;
    });
  }

  function addManual(e: Event) {
    e.preventDefault();
    const problem = talkProblem(manualTitle, manualTerms);
    if (problem) return manual.setMsg({ kind: "error", text: problem });
    void manual.run(async () => {
      await adminApi.createTalk(event.id, { title: manualTitle.trim(), searchTerms: cleanTerms(manualTerms), source: "manual" });
      setManualTitle("");
      setManualTerms([""]);
      await reload();
      return "Title added.";
    });
  }

  const generator = event.aiProvider ? PROVIDER_LABELS[event.aiProvider] : "the backup title pool";
  const keptCount = batch?.items.filter((s) => s.keep).length ?? 0;

  return (
    <section class="card">
      <h2>Talks <span class="muted small">({talks.length})</span></h2>

      <form class="row" onSubmit={generate}>
        <button class="primary" disabled={gen.busy}>{gen.busy ? "Generating..." : `Generate ${count || "N"} titles`}</button>
        <label class="inline">How many
          <input type="number" min={1} max={30} class="narrow" value={count} onInput={(e) => setCount(e.currentTarget.value)} />
        </label>
        <span class="muted small">using {generator}{event.topics.length ? ` · topics: ${event.topics.join(", ")}` : " · no topics set"}</span>
      </form>
      <Notice msg={gen.msg} />

      {batch && batch.items.length > 0 && (
        <div class="suggestions">
          {batch.warning && <p class="notice warn" role="status">{batch.warning}</p>}
          <p class="muted small">
            {batch.source === "backup" ? "From the backup title pool." : `From ${PROVIDER_LABELS[batch.source]}.`} Edit anything, untick what you don't want, then save.
          </p>
          {batch.items.map((s, i) => (
            <div class={s.keep ? "suggestion" : "suggestion dropped"} key={s.key}>
              <label class="keep">
                <input type="checkbox" checked={s.keep} onChange={(e) => patchItem(s.key, { keep: e.currentTarget.checked })} />
                <span class="sr-only">Keep suggestion {i + 1}</span>
              </label>
              <div class="grow">
                <input class="title-input" value={s.title} maxLength={MAX_TITLE_LEN} aria-label={`Suggested title ${i + 1}`} onInput={(e) => patchItem(s.key, { title: e.currentTarget.value })} />
                <TermsEditor terms={s.searchTerms} label={s.title} onChange={(t) => patchItem(s.key, { searchTerms: t })} />
              </div>
            </div>
          ))}
          <div class="save-row">
            <button class="primary" disabled={keep.busy || keptCount === 0} onClick={saveKept}>
              {keep.busy ? "Saving..." : `Save ${keptCount} kept title${keptCount === 1 ? "" : "s"}`}
            </button>
            <button disabled={keep.busy} onClick={() => setBatch(null)}>Discard suggestions</button>
            <Notice msg={keep.msg} />
          </div>
        </div>
      )}
      {!batch && keep.msg && <Notice msg={keep.msg} />}

      <details class="manual">
        <summary>Add title manually</summary>
        <form onSubmit={addManual}>
          <input class="title-input" placeholder="Talk title" aria-label="Manual talk title" value={manualTitle} maxLength={MAX_TITLE_LEN} onInput={(e) => setManualTitle(e.currentTarget.value)} />
          <TermsEditor terms={manualTerms} label="new title" onChange={setManualTerms} />
          <button class="primary" disabled={manual.busy}>{manual.busy ? "Adding..." : "Add title"}</button>
          <Notice msg={manual.msg} />
        </form>
      </details>

      {talks.length === 0 ? (
        <p class="muted">No talks yet. Generate some titles or add one manually.</p>
      ) : (
        <ul class="talks">
          {talks.map((t) => (
            <TalkRow key={t.id} event={event} unsplashUrl={detail.unsplashUrl} talk={t} talks={talks} presenters={presenters} reload={reload} />
          ))}
        </ul>
      )}
    </section>
  );
}
