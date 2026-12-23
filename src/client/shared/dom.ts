import { logoUrl } from "./api";

type Child = Node | string | null | undefined | false;

/** Builds an element. Strings become text nodes — never HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { class?: string; text?: string; attrs?: Record<string, string> } = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
  }
  return node;
}

/** Only http(s) links are allowed into href attributes. */
export function safeHref(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

/** Bottom-right event logo. Removes itself if it fails to load, so it never shows broken. */
export function logoOverlay(eventId: string): HTMLImageElement {
  const img = el("img", { class: "logo", attrs: { alt: "", src: logoUrl(eventId) } });
  img.addEventListener("error", () => img.remove());
  return img;
}

export function isTypingTarget(t: EventTarget | null): boolean {
  return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement;
}
