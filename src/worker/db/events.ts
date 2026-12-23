import { defaultSettings, type EventRecord, type EventSettings } from "../../shared/types";
import { newId } from "../ids";

interface EventRow {
  id: string; name: string; slide_count: number; delay_seconds: number; mode: string; content_filter: string;
  ai_provider: string | null; topics: string; intro: string; has_logo: number; created_at: string; updated_at: string;
}

const COLS = `id, name, slide_count, delay_seconds, mode, content_filter, ai_provider, topics, intro,
  logo IS NOT NULL AS has_logo, created_at, updated_at`;

function toEvent(r: EventRow): EventRecord {
  return {
    id: r.id, name: r.name, slideCount: r.slide_count, delaySeconds: r.delay_seconds,
    mode: r.mode as EventRecord["mode"], contentFilter: r.content_filter as EventRecord["contentFilter"],
    aiProvider: r.ai_provider as EventRecord["aiProvider"],
    topics: JSON.parse(r.topics), intro: JSON.parse(r.intro),
    hasLogo: !!r.has_logo, createdAt: r.created_at, updatedAt: r.updated_at,
  };
}

export async function createEvent(db: D1Database, name: string): Promise<EventRecord> {
  const id = newId();
  const s = defaultSettings(name);
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO events (id, name, slide_count, delay_seconds, mode, content_filter, ai_provider, topics, intro, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`,
    )
    .bind(id, s.name, s.slideCount, s.delaySeconds, s.mode, s.contentFilter, s.aiProvider, JSON.stringify(s.topics), JSON.stringify(s.intro), now)
    .run();
  return (await getEvent(db, id))!;
}

export async function getEvent(db: D1Database, id: string): Promise<EventRecord | null> {
  const row = await db.prepare(`SELECT ${COLS} FROM events WHERE id = ?1`).bind(id).first<EventRow>();
  return row ? toEvent(row) : null;
}

export async function listEvents(db: D1Database): Promise<EventRecord[]> {
  const { results } = await db.prepare(`SELECT ${COLS} FROM events ORDER BY created_at DESC, rowid DESC`).all<EventRow>();
  return results.map(toEvent);
}

export async function updateEvent(db: D1Database, id: string, patch: Partial<EventSettings>): Promise<EventRecord | null> {
  const cur = await getEvent(db, id);
  if (!cur) return null;
  const m = { ...cur, ...patch };
  await db
    .prepare(
      `UPDATE events SET name = ?2, slide_count = ?3, delay_seconds = ?4, mode = ?5, content_filter = ?6,
         ai_provider = ?7, topics = ?8, intro = ?9, updated_at = ?10 WHERE id = ?1`,
    )
    .bind(id, m.name, m.slideCount, m.delaySeconds, m.mode, m.contentFilter, m.aiProvider, JSON.stringify(m.topics), JSON.stringify(m.intro), new Date().toISOString())
    .run();
  return getEvent(db, id);
}

export async function deleteEvent(db: D1Database, id: string): Promise<boolean> {
  const res = await db.prepare("DELETE FROM events WHERE id = ?1").bind(id).run();
  return res.meta.changes > 0;
}

export async function setLogo(db: D1Database, id: string, bytes: ArrayBuffer | null, type: string | null): Promise<void> {
  await db
    .prepare("UPDATE events SET logo = ?2, logo_type = ?3, updated_at = ?4 WHERE id = ?1")
    .bind(id, bytes, bytes ? type : null, new Date().toISOString())
    .run();
}

export async function getLogo(db: D1Database, id: string): Promise<{ bytes: ArrayBuffer; type: string } | null> {
  const row = await db.prepare("SELECT logo, logo_type FROM events WHERE id = ?1").bind(id).first<{ logo: ArrayBuffer | ArrayBufferView | number[] | null; logo_type: string | null }>();
  if (!row || !row.logo) return null;
  return { bytes: toArrayBuffer(row.logo), type: row.logo_type ?? "application/octet-stream" };
}

/** D1 returns BLOBs as number[]; normalize to a real ArrayBuffer. */
function toArrayBuffer(v: ArrayBuffer | ArrayBufferView | number[]): ArrayBuffer {
  if (v instanceof ArrayBuffer) return v;
  if (ArrayBuffer.isView(v)) return new Uint8Array(v.buffer, v.byteOffset, v.byteLength).slice().buffer;
  return new Uint8Array(v).buffer;
}
