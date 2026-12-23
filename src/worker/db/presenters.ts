import type { Presenter } from "../../shared/types";
import { newId } from "../ids";

interface Row { id: string; event_id: string; name: string; position: number; played_at: string | null }

const toPresenter = (r: Row): Presenter => ({ id: r.id, eventId: r.event_id, name: r.name, position: r.position, playedAt: r.played_at });

export async function listPresenters(db: D1Database, eventId: string): Promise<Presenter[]> {
  const { results } = await db.prepare("SELECT * FROM presenters WHERE event_id = ?1 ORDER BY position").bind(eventId).all<Row>();
  return results.map(toPresenter);
}

/** Keeps given ids (and their played_at), deletes omitted rows, positions = array index. */
export async function replacePresenters(db: D1Database, eventId: string, list: { id?: string; name: string }[]): Promise<Presenter[]> {
  const existing = new Set((await listPresenters(db, eventId)).map((p) => p.id));
  const keep = new Set<string>();
  const stmts: D1PreparedStatement[] = [];
  list.forEach((item, i) => {
    if (item.id && existing.has(item.id) && !keep.has(item.id)) {
      keep.add(item.id);
      stmts.push(db.prepare("UPDATE presenters SET name = ?3, position = ?4 WHERE id = ?1 AND event_id = ?2").bind(item.id, eventId, item.name, i));
    } else {
      stmts.push(db.prepare("INSERT INTO presenters (id, event_id, name, position) VALUES (?1, ?2, ?3, ?4)").bind(newId(), eventId, item.name, i));
    }
  });
  for (const id of existing) {
    if (!keep.has(id)) stmts.unshift(db.prepare("DELETE FROM presenters WHERE id = ?1 AND event_id = ?2").bind(id, eventId));
  }
  if (stmts.length) await db.batch(stmts);
  return listPresenters(db, eventId);
}

export async function setPlayed(db: D1Database, eventId: string, presenterId: string, played: boolean): Promise<boolean> {
  const res = await db
    .prepare("UPDATE presenters SET played_at = ?3 WHERE id = ?1 AND event_id = ?2")
    .bind(presenterId, eventId, played ? new Date().toISOString() : null)
    .run();
  return res.meta.changes > 0;
}
