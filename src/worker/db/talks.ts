import type { Talk, TalkSource } from "../../shared/types";
import { newId } from "../ids";

interface Row { id: string; event_id: string; presenter_id: string | null; title: string; search_terms: string; source: string }

const toTalk = (r: Row): Talk => ({
  id: r.id, eventId: r.event_id, presenterId: r.presenter_id, title: r.title,
  searchTerms: JSON.parse(r.search_terms), source: r.source as TalkSource,
});

export async function listTalks(db: D1Database, eventId: string): Promise<Talk[]> {
  const { results } = await db.prepare("SELECT * FROM talks WHERE event_id = ?1 ORDER BY created_at, rowid").bind(eventId).all<Row>();
  return results.map(toTalk);
}

export async function getTalk(db: D1Database, eventId: string, talkId: string): Promise<Talk | null> {
  const row = await db.prepare("SELECT * FROM talks WHERE id = ?1 AND event_id = ?2").bind(talkId, eventId).first<Row>();
  return row ? toTalk(row) : null;
}

export async function createTalk(
  db: D1Database,
  eventId: string,
  t: { title: string; searchTerms: string[]; source: TalkSource; presenterId?: string | null },
): Promise<Talk> {
  const id = newId();
  await db
    .prepare("INSERT INTO talks (id, event_id, presenter_id, title, search_terms, source, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(id, eventId, t.presenterId ?? null, t.title, JSON.stringify(t.searchTerms), t.source, new Date().toISOString())
    .run();
  return (await getTalk(db, eventId, id))!;
}

export async function updateTalk(
  db: D1Database,
  eventId: string,
  talkId: string,
  patch: { title?: string; searchTerms?: string[]; presenterId?: string | null },
): Promise<Talk | null> {
  const cur = await getTalk(db, eventId, talkId);
  if (!cur) return null;
  const m = { ...cur, ...patch };
  await db
    .prepare("UPDATE talks SET title = ?3, search_terms = ?4, presenter_id = ?5 WHERE id = ?1 AND event_id = ?2")
    .bind(talkId, eventId, m.title, JSON.stringify(m.searchTerms), m.presenterId)
    .run();
  return getTalk(db, eventId, talkId);
}

export async function deleteTalk(db: D1Database, eventId: string, talkId: string): Promise<boolean> {
  const res = await db.prepare("DELETE FROM talks WHERE id = ?1 AND event_id = ?2").bind(talkId, eventId).run();
  return res.meta.changes > 0;
}

export async function findTalkByPresenter(db: D1Database, eventId: string, presenterId: string): Promise<Talk | null> {
  const row = await db.prepare("SELECT * FROM talks WHERE event_id = ?1 AND presenter_id = ?2").bind(eventId, presenterId).first<Row>();
  return row ? toTalk(row) : null;
}

export async function assignRandomUnassigned(db: D1Database, eventId: string, presenterId: string): Promise<Talk | null> {
  const row = await db
    .prepare(
      `UPDATE talks SET presenter_id = ?1
       WHERE id = (SELECT id FROM talks WHERE event_id = ?2 AND presenter_id IS NULL ORDER BY random() LIMIT 1)
       RETURNING *`,
    )
    .bind(presenterId, eventId)
    .first<Row>();
  return row ? toTalk(row) : null;
}

export async function getLiveFetchFailedAt(db: D1Database, talkId: string): Promise<string | null> {
  const row = await db.prepare("SELECT live_fetch_failed_at AS t FROM talks WHERE id = ?1").bind(talkId).first<{ t: string | null }>();
  return row?.t ?? null;
}

/** Atomically claims the right to call Unsplash for this talk's live set. Only one concurrent caller wins. */
export async function claimLiveFetch(
  db: D1Database, talkId: string, nowIso: string, startedCutoffIso: string, failedCutoffIso: string,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE talks SET live_fetch_started_at = ?2
       WHERE id = ?1
         AND (live_fetch_started_at IS NULL OR live_fetch_started_at < ?3)
         AND (live_fetch_failed_at IS NULL OR live_fetch_failed_at < ?4)`,
    )
    .bind(talkId, nowIso, startedCutoffIso, failedCutoffIso)
    .run();
  return res.meta.changes > 0;
}

/** Releases the claim and records (or clears, with null) the failure time. */
export async function finishLiveFetch(db: D1Database, talkId: string, failedAtIso: string | null): Promise<void> {
  await db.prepare("UPDATE talks SET live_fetch_started_at = NULL, live_fetch_failed_at = ?2 WHERE id = ?1").bind(talkId, failedAtIso).run();
}
