import { useState } from "preact/hooks";
import { LIMITS, type EventDetail, type EventRecord, type EventSettings, type ProviderId } from "../../shared/types";
import { adminApi } from "../shared/api";
import { LogoField } from "./LogoField";
import { Notice, useAction } from "./ui";

export const PROVIDER_LABELS: Record<ProviderId, string> = {
  "workers-ai": "Workers AI",
  anthropic: "Anthropic (Claude)",
  openai: "OpenAI",
  gemini: "Google Gemini",
};

const MAX_TOPICS = 20;
const MAX_TOPIC_LEN = 60;
const MAX_INTRO_LEN = 200;

/** Numbers stay strings while typing; intro lists are edited one item per line. */
interface Draft {
  name: string; slideCount: string; delaySeconds: string; mode: EventSettings["mode"]; contentFilter: EventSettings["contentFilter"];
  aiProvider: ProviderId | null; topics: string[]; welcome: string; subtitle: string; howToPlay: string; housekeeping: string;
}

const toDraft = (e: EventRecord): Draft => ({
  name: e.name, slideCount: String(e.slideCount), delaySeconds: String(e.delaySeconds), mode: e.mode, contentFilter: e.contentFilter,
  aiProvider: e.aiProvider, topics: e.topics, welcome: e.intro.welcome, subtitle: e.intro.subtitle,
  howToPlay: e.intro.howToPlay.join("\n"), housekeeping: e.intro.housekeeping.join("\n"),
});

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

function inRange(v: string, r: { min: number; max: number }): number | null {
  const n = Number(v);
  return /^\d+$/.test(v.trim()) && n >= r.min && n <= r.max ? n : null;
}

/** Validates the draft into a PATCH body, or returns an error text. */
function toPatch(d: Draft): Partial<EventSettings> | string {
  const name = d.name.trim();
  if (!name || name.length > 100) return "Name must be 1-100 characters.";
  const slideCount = inRange(d.slideCount, LIMITS.slideCount);
  if (slideCount === null) return `Slide count must be ${LIMITS.slideCount.min}-${LIMITS.slideCount.max}.`;
  const delaySeconds = inRange(d.delaySeconds, LIMITS.delaySeconds);
  if (delaySeconds === null) return `Delay must be ${LIMITS.delaySeconds.min}-${LIMITS.delaySeconds.max} seconds.`;
  const welcome = d.welcome.trim();
  const subtitle = d.subtitle.trim();
  if (!welcome || !subtitle) return "Welcome and subtitle can't be empty.";
  const howToPlay = lines(d.howToPlay);
  const housekeeping = lines(d.housekeeping);
  const all = [welcome, subtitle, ...howToPlay, ...housekeeping];
  if (all.some((s) => s.length > MAX_INTRO_LEN)) return `Intro lines must be at most ${MAX_INTRO_LEN} characters.`;
  if (howToPlay.length > 20 || housekeeping.length > 20) return "At most 20 lines per intro list.";
  return {
    name, slideCount, delaySeconds, mode: d.mode, contentFilter: d.contentFilter, aiProvider: d.aiProvider, topics: d.topics,
    intro: { welcome, subtitle, howToPlay, housekeeping },
  };
}

export function SettingsSection({ detail, onSaved, onLogoChanged }: {
  detail: EventDetail; onSaved: (e: EventRecord) => void; onLogoChanged: () => Promise<void>;
}) {
  const [draft, setDraft] = useState<Draft>(() => toDraft(detail.event));
  const [saved, setSaved] = useState<Draft>(() => toDraft(detail.event));
  const [topic, setTopic] = useState("");
  const save = useAction();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  const providerOptions = [...detail.providers];
  if (draft.aiProvider && !providerOptions.includes(draft.aiProvider)) providerOptions.push(draft.aiProvider);

  function addTopic(e: Event) {
    e.preventDefault();
    const t = topic.trim().slice(0, MAX_TOPIC_LEN);
    if (!t) return;
    if (draft.topics.length >= MAX_TOPICS) return save.setMsg({ kind: "error", text: `At most ${MAX_TOPICS} topics.` });
    if (!draft.topics.some((x) => x.toLowerCase() === t.toLowerCase())) set("topics", [...draft.topics, t]);
    setTopic("");
  }

  function onSave() {
    const patch = toPatch(draft);
    if (typeof patch === "string") return save.setMsg({ kind: "error", text: patch });
    void save.run(async () => {
      const ev = await adminApi.updateEvent(detail.event.id, patch);
      setDraft(toDraft(ev));
      setSaved(toDraft(ev));
      onSaved(ev);
      return "Saved.";
    });
  }

  const isIgnite = draft.slideCount === "20" && draft.delaySeconds === "15";

  return (
    <section class="card">
      <h2>Settings</h2>
      <div class="grid">
        <label class="span-2">Event name
          <input value={draft.name} maxLength={100} onInput={(e) => set("name", e.currentTarget.value)} />
        </label>
        <label>Slides per talk
          <input type="number" min={LIMITS.slideCount.min} max={LIMITS.slideCount.max} value={draft.slideCount} onInput={(e) => set("slideCount", e.currentTarget.value)} />
        </label>
        <label>Seconds per slide
          <input type="number" min={LIMITS.delaySeconds.min} max={LIMITS.delaySeconds.max} value={draft.delaySeconds} onInput={(e) => set("delaySeconds", e.currentTarget.value)} />
        </label>
        <div class="preset">
          <button type="button" disabled={isIgnite} onClick={() => setDraft((d) => ({ ...d, slideCount: "20", delaySeconds: "15" }))}>Ignite 20×15</button>
          <span class="muted small">{isIgnite ? "Ignite timing (5 min talks)" : "20 slides, 15 s each"}</span>
        </div>
        <label>Photo mode
          <select value={draft.mode} onChange={(e) => set("mode", e.currentTarget.value as Draft["mode"])}>
            <option value="live">Live - fetch photos when a talk launches</option>
            <option value="prefetched">Pre-fetched - use photos chosen below</option>
          </select>
        </label>
        <label>Content filter
          <select value={draft.contentFilter} onChange={(e) => set("contentFilter", e.currentTarget.value as Draft["contentFilter"])}>
            <option value="high">High (safest)</option>
            <option value="low">Low</option>
          </select>
        </label>
        <label class="span-2">Title generator
          <select value={draft.aiProvider ?? ""} onChange={(e) => set("aiProvider", (e.currentTarget.value || null) as ProviderId | null)}>
            <option value="">None (backup titles)</option>
            {providerOptions.map((p) => (
              <option key={p} value={p}>{PROVIDER_LABELS[p]}{detail.providers.includes(p) ? "" : " (not configured)"}</option>
            ))}
          </select>
        </label>
        {detail.providers.length === 0 && <p class="muted small span-2 hint">No AI provider is configured; titles come from the backup pool.</p>}
      </div>

      <h3>Topics <span class="muted small">steer generated titles ({draft.topics.length}/{MAX_TOPICS})</span></h3>
      <div class="chips">
        {draft.topics.map((t, i) => (
          <span class="chip" key={t}>
            {t}
            <button type="button" aria-label={`Remove topic ${t}`} onClick={() => set("topics", draft.topics.filter((_, j) => j !== i))}>×</button>
          </span>
        ))}
        {draft.topics.length === 0 && <span class="muted small">No topics yet.</span>}
      </div>
      <form class="row" onSubmit={addTopic}>
        <input class="grow" placeholder="Add a topic, e.g. kubernetes" aria-label="New topic" value={topic} maxLength={MAX_TOPIC_LEN} onInput={(e) => setTopic(e.currentTarget.value)} />
        <button>Add topic</button>
      </form>

      <h3>Intro slides</h3>
      <div class="grid">
        <label>Welcome
          <input value={draft.welcome} maxLength={MAX_INTRO_LEN} onInput={(e) => set("welcome", e.currentTarget.value)} />
        </label>
        <label>Subtitle
          <input value={draft.subtitle} maxLength={MAX_INTRO_LEN} onInput={(e) => set("subtitle", e.currentTarget.value)} />
        </label>
        <label>How to play <span class="muted small">one per line</span>
          <textarea rows={5} value={draft.howToPlay} onInput={(e) => set("howToPlay", e.currentTarget.value)} />
        </label>
        <label>Housekeeping <span class="muted small">one per line</span>
          <textarea rows={5} value={draft.housekeeping} onInput={(e) => set("housekeeping", e.currentTarget.value)} />
        </label>
      </div>

      <div class="save-row">
        <button class="primary" disabled={save.busy || !dirty} onClick={onSave}>{save.busy ? "Saving..." : "Save settings"}</button>
        {dirty && <span class="muted small">Unsaved changes</span>}
        <Notice msg={save.msg} />
      </div>

      <h3>Logo</h3>
      <LogoField eventId={detail.event.id} hasLogo={detail.event.hasLogo} onChanged={onLogoChanged} />
    </section>
  );
}
