import type { DeckKind, Photo } from "../../shared/types";

interface Row {
  unsplash_id: string; url: string; photographer_name: string; photographer_url: string; download_location: string; alt: string | null;
}

const toPhoto = (r: Row): Photo => ({
  unsplashId: r.unsplash_id, url: r.url, photographerName: r.photographer_name,
  photographerUrl: r.photographer_url, downloadLocation: r.download_location, alt: r.alt,
});

const INSERT = `INSERT OR REPLACE INTO photos
  (talk_id, kind, position, unsplash_id, url, photographer_name, photographer_url, download_location, alt)
  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`;

const bindPhoto = (db: D1Database, talkId: string, kind: DeckKind, position: number, p: Photo) =>
  db.prepare(INSERT).bind(talkId, kind, position, p.unsplashId, p.url, p.photographerName, p.photographerUrl, p.downloadLocation, p.alt);

export async function getPhotoSet(db: D1Database, talkId: string, kind: DeckKind): Promise<Photo[] | null> {
  const { results } = await db.prepare("SELECT * FROM photos WHERE talk_id = ?1 AND kind = ?2 ORDER BY position").bind(talkId, kind).all<Row>();
  return results.length ? results.map(toPhoto) : null;
}

export async function savePhotoSet(db: D1Database, talkId: string, kind: DeckKind, photos: Photo[]): Promise<void> {
  await db.batch([
    db.prepare("DELETE FROM photos WHERE talk_id = ?1 AND kind = ?2").bind(talkId, kind),
    ...photos.map((p, i) => bindPhoto(db, talkId, kind, i, p)),
  ]);
}

export async function clearPhotoSet(db: D1Database, talkId: string, kind: DeckKind): Promise<void> {
  await db.prepare("DELETE FROM photos WHERE talk_id = ?1 AND kind = ?2").bind(talkId, kind).run();
}

export async function replacePhotoAt(db: D1Database, talkId: string, kind: DeckKind, position: number, photo: Photo): Promise<void> {
  await bindPhoto(db, talkId, kind, position, photo).run();
}

export async function findPhoto(db: D1Database, talkId: string, unsplashId: string): Promise<Photo | null> {
  const row = await db.prepare("SELECT * FROM photos WHERE talk_id = ?1 AND unsplash_id = ?2 LIMIT 1").bind(talkId, unsplashId).first<Row>();
  return row ? toPhoto(row) : null;
}

/** Atomic single-statement insert; does nothing if any photo already exists for (talk, kind). Never deletes. */
export async function savePhotoSetIfAbsent(db: D1Database, talkId: string, kind: DeckKind, photos: Photo[]): Promise<void> {
  await db
    .prepare(
      `INSERT INTO photos (talk_id, kind, position, unsplash_id, url, photographer_name, photographer_url, download_location, alt)
       SELECT ?1, ?2, CAST(key AS INTEGER), json_extract(value, '$.unsplashId'), json_extract(value, '$.url'),
              json_extract(value, '$.photographerName'), json_extract(value, '$.photographerUrl'),
              json_extract(value, '$.downloadLocation'), json_extract(value, '$.alt')
       FROM json_each(?3)
       WHERE NOT EXISTS (SELECT 1 FROM photos WHERE talk_id = ?1 AND kind = ?2)`,
    )
    .bind(talkId, kind, JSON.stringify(photos))
    .run();
}

/** True only for the call that flips download_triggered_at from NULL. */
export async function markDownloadTriggered(db: D1Database, talkId: string, unsplashId: string): Promise<boolean> {
  const res = await db
    .prepare("UPDATE photos SET download_triggered_at = ?3 WHERE talk_id = ?1 AND unsplash_id = ?2 AND download_triggered_at IS NULL")
    .bind(talkId, unsplashId, new Date().toISOString())
    .run();
  return res.meta.changes > 0;
}

/**
 * Unsplash ids already stored for any talk in the event, so new decks can avoid reusing them.
 * `except` leaves out the one set about to be replaced (its photos are being thrown away).
 */
export async function listEventPhotoIds(
  db: D1Database,
  eventId: string,
  except?: { talkId: string; kind: DeckKind },
): Promise<Set<string>> {
  const { results } = await db
    .prepare(
      `SELECT DISTINCT p.unsplash_id FROM photos p JOIN talks t ON t.id = p.talk_id
       WHERE t.event_id = ?1 AND NOT (p.talk_id IS ?2 AND p.kind IS ?3)`,
    )
    .bind(eventId, except?.talkId ?? null, except?.kind ?? null)
    .all<{ unsplash_id: string }>();
  return new Set(results.map((r) => r.unsplash_id));
}
