import { useState } from "preact/hooks";
import { LIMITS } from "../../shared/types";
import { LOGO_TYPES, adminApi, logoUrl, type LogoType } from "../shared/api";
import { Notice, useAction } from "./ui";

/** Uploads immediately on pick (an explicit action); checks type and size before sending. */
export function LogoField({ eventId, hasLogo, onChanged }: { eventId: string; hasLogo: boolean; onChanged: () => Promise<void> }) {
  const [version, setVersion] = useState(() => Date.now());
  const act = useAction();

  function onPick(e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    if (!LOGO_TYPES.includes(file.type as LogoType)) return act.setMsg({ kind: "error", text: "Logo must be a PNG, JPEG, WebP or GIF image." });
    if (file.size > LIMITS.logoBytes) {
      return act.setMsg({ kind: "error", text: `That file is ${(file.size / 1_000_000).toFixed(1)} MB; the limit is 1 MB.` });
    }
    void act.run(async () => {
      await adminApi.uploadLogo(eventId, file);
      setVersion(Date.now());
      await onChanged();
      return "Logo uploaded.";
    });
  }

  function onRemove() {
    if (!window.confirm("Remove the logo?")) return;
    void act.run(async () => {
      await adminApi.deleteLogo(eventId);
      await onChanged();
      return "Logo removed.";
    });
  }

  return (
    <div class="logo-field">
      {hasLogo ? <img class="logo-preview" src={`${logoUrl(eventId)}?v=${version}`} alt="Event logo" /> : <span class="muted small">No logo.</span>}
      <label class="button">
        {hasLogo ? "Replace logo" : "Upload logo"}
        <input class="sr-only" type="file" accept={LOGO_TYPES.join(",")} disabled={act.busy} onChange={onPick} />
      </label>
      {hasLogo && <button class="danger" disabled={act.busy} onClick={onRemove}>Remove</button>}
      <span class="muted small">PNG, JPEG, WebP or GIF, up to 1 MB.</span>
      <Notice msg={act.msg} />
    </div>
  );
}
