import { useState } from "preact/hooks";

export type Msg = { kind: "ok" | "warn" | "error"; text: string } | null;

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Inline status line: never a dead end, never an alert(). */
export function Notice({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p class={`notice ${msg.kind}`} role={msg.kind === "error" ? "alert" : "status"}>
      {msg.text}
    </p>
  );
}

/**
 * Runs one async action at a time with a busy flag and an inline message.
 * The action may return a success text to show; a thrown error becomes the error text.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  async function run(fn: () => Promise<string | void>): Promise<boolean> {
    setBusy(true);
    setMsg(null);
    try {
      const text = await fn();
      if (text) setMsg({ kind: "ok", text });
      return true;
    } catch (e) {
      setMsg({ kind: "error", text: errText(e) });
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, msg, setMsg, run };
}

export const MAX_TERMS = 4;
export const MAX_TERM_LEN = 60;
export const MAX_TITLE_LEN = 120;

/** Trims, drops empties. */
export const cleanTerms = (terms: string[]) => terms.map((t) => t.trim()).filter(Boolean);

/** Returns an error text, or null when the title + terms will pass server validation. */
export function talkProblem(title: string, terms: string[]): string | null {
  const t = title.trim();
  if (!t) return "Title can't be empty.";
  if (t.length > MAX_TITLE_LEN) return `Title must be at most ${MAX_TITLE_LEN} characters.`;
  const clean = cleanTerms(terms);
  if (clean.length === 0) return "Add at least one search term.";
  if (clean.length > MAX_TERMS) return `At most ${MAX_TERMS} search terms.`;
  if (clean.some((s) => s.length > MAX_TERM_LEN)) return `Search terms must be at most ${MAX_TERM_LEN} characters.`;
  return null;
}

export function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** Ordered photo search terms: the first one leads (it fills most slides). */
export function TermsEditor({ terms, onChange, label }: { terms: string[]; onChange: (t: string[]) => void; label: string }) {
  const set = (i: number, v: string) => onChange(terms.map((t, j) => (j === i ? v : t)));
  return (
    <div class="terms" role="group" aria-label={`Search terms for ${label}`}>
      {terms.map((t, i) => (
        <div class="term" key={i}>
          <span class={i === 0 ? "tag lead" : "tag"}>{i === 0 ? "leads" : `#${i + 1}`}</span>
          <input
            value={t}
            maxLength={MAX_TERM_LEN}
            aria-label={`Search term ${i + 1}`}
            onInput={(e) => set(i, e.currentTarget.value)}
          />
          <button type="button" class="icon" title="Move up" aria-label="Move term up" disabled={i === 0} onClick={() => onChange(move(terms, i, i - 1))}>↑</button>
          <button type="button" class="icon" title="Move down" aria-label="Move term down" disabled={i === terms.length - 1} onClick={() => onChange(move(terms, i, i + 1))}>↓</button>
          <button type="button" class="icon" title="Remove" aria-label="Remove term" disabled={terms.length <= 1} onClick={() => onChange(terms.filter((_, j) => j !== i))}>×</button>
        </div>
      ))}
      {terms.length < MAX_TERMS && (
        <button type="button" class="link" onClick={() => onChange([...terms, ""])}>+ search term</button>
      )}
    </div>
  );
}
