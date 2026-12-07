// Feedback on images made. Saved per person: while a piece of feedback is switched on, its corrections go
// into every later prompt for that person (see planRequest), and Replace sends the replaced image's own.
import { cleanNote, cleanReasons } from '../../shared/feedback';
import { db, many, maybe, one } from '../db/pool';
import { badRequest, notFound } from '../lib/errors';
import { blobs } from '../storage';

export async function addFeedback(candidateId: string, input: { reasons?: unknown; note?: unknown }) {
  const reasons = cleanReasons(input?.reasons);
  const note = cleanNote(input?.note);
  if (!reasons.length && !note) throw badRequest('NO_FEEDBACK', 'Choose what’s wrong, or write a note.');
  const c = await maybe(
    db(),
    `select c.id, s.person_id from studio.candidates c join studio.shots s on s.id = c.shot_id where c.id = $1 and c.purged_at is null`,
    [candidateId],
  );
  if (!c) throw notFound('That image no longer exists.');
  return one(db(), `insert into studio.feedback (person_id, candidate_id, reasons, note) values ($1, $2, $3, $4) returning *`, [
    c.person_id,
    candidateId,
    reasons,
    note,
  ]);
}

export async function feedbackFor(candidateId: string) {
  return many(db(), 'select * from studio.feedback where candidate_id = $1 and deleted_at is null order by created_at desc', [candidateId]);
}

/** Every piece of feedback on this person's images, newest first, with the image it was about. */
export async function lessons(personId: string) {
  const rows = await many(
    db(),
    `select f.*, c.blob_key, c.deleted_at as image_deleted_at, s.name as shot_name, g.name as gallery_name
     from studio.feedback f
     left join studio.candidates c on c.id = f.candidate_id and c.purged_at is null
     left join studio.shots s on s.id = c.shot_id
     left join studio.galleries g on g.id = c.gallery_id
     where f.person_id = $1 and f.deleted_at is null
     order by f.created_at desc`,
    [personId],
  );
  const keys = rows.map((r) => r.blob_key).filter(Boolean);
  const urls = keys.length ? await blobs().signedUrls('candidates', keys, 3600) : {};
  return rows.map(({ blob_key, ...r }) => ({ ...r, image_url: blob_key ? urls[blob_key] ?? null : null }));
}

export async function setActive(id: string, active: unknown) {
  if (typeof active !== 'boolean') throw badRequest('ACTIVE', 'Say whether this lesson is on or off.');
  const r = await maybe(db(), 'update studio.feedback set active = $2 where id = $1 and deleted_at is null returning *', [id, active]);
  if (!r) throw notFound('That feedback no longer exists.');
  return r;
}

export async function removeFeedback(id: string) {
  const r = await maybe(db(), 'update studio.feedback set deleted_at = now() where id = $1 and deleted_at is null returning id', [id]);
  if (!r) throw notFound('That feedback no longer exists.');
  return { deleted: true };
}
