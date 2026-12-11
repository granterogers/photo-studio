import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { FIX_PREFIX, LESSONS_PREFIX, cleanNote, fixText, lessonsText } from '../shared/feedback';
import { REALISM } from '../shared/looks';
import { explainPrompt } from '../shared/promptParts';
import { db } from '../server/db/pool';
import { stubCalls } from '../server/engines/stub';
import { api, approvedActivePhotos, drain, galleryWithShot, key, reset, setup } from './helpers';

beforeAll(setup);
beforeEach(reset);

const made = async (shotId: string) => (await db().query('select * from studio.candidates where shot_id = $1 order by version', [shotId])).rows;

describe('feedback on images made', () => {
  it('turns reasons and notes into corrections, once each, notes quoted safely', () => {
    const t = lessonsText([
      { reasons: ['age', 'skin', 'unknown'], note: 'my beard is "greyer"\nthan that' },
      { reasons: ['skin'], note: '' },
    ]);
    expect(t.startsWith(LESSONS_PREFIX)).toBe(true);
    expect(t.match(/Show their real age/g)).toHaveLength(1);
    expect(t.match(/unretouched skin texture/g)).toHaveLength(1);
    expect(t).toContain(`The person in the photos said: "my beard is 'greyer' than that".`);
    expect(lessonsText([])).toBe('');
    expect(fixText([{ reasons: ['hands'], note: '' }]).startsWith(FIX_PREFIX)).toBe(true);
    expect(cleanNote('x'.repeat(500))).toHaveLength(300);
  });

  it('labels the feedback parts of a prompt', () => {
    const parts = explainPrompt(['Gallery.', 'Shot.', lessonsText([{ reasons: ['age'], note: '' }]), fixText([{ reasons: ['hands'], note: '' }])].join('\n\n'), 'Gallery.', 'Shot.');
    expect(parts.map((p) => p.label)).toEqual(['Your gallery prompt', "Your shot's prompt", 'Lessons from your feedback', 'Your feedback on the last version']);
  });

  it('is saved as a lesson for the person, goes into later prompts, and Replace fixes that image', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    const [first] = await made(shot.id);
    expect(stubCalls[0].prompt).not.toContain(LESSONS_PREFIX);

    // Nothing to say, or an unknown image: refused.
    expect((await api('POST', `/api/candidates/${first.id}/feedback`, { reasons: ['nope'], note: '  ' })).status).toBe(400);
    expect((await api('POST', '/api/candidates/00000000-0000-4000-8000-00000000abcd/feedback', { reasons: ['age'] })).status).toBe(404);

    const fb = await api('POST', `/api/candidates/${first.id}/feedback`, { reasons: ['age', 'skin'], note: 'My beard is greyer than that' });
    expect(fb.status).toBe(200);
    expect(fb.json.feedback.person_id).toBe('00000000-0000-4000-8000-000000000001');
    expect((await api('GET', `/api/candidates/${first.id}`)).json.feedback).toHaveLength(1);
    const g = await api('GET', `/api/galleries/${shot.gallery_id}`);
    expect(g.json.shots[0].candidates[0].feedback[0].reasons).toEqual(['age', 'skin']);

    // The Replace preview and request carry this image's feedback as the fix, not repeated as a lesson.
    const plan = await api('POST', `/api/shots/${shot.id}/plan`, { engineIds: ['stub'], replaces: first.id });
    expect(plan.json.plans[0].finalPrompt).toContain(FIX_PREFIX);
    expect(plan.json.plans[0].finalPrompt).not.toContain(LESSONS_PREFIX);
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key(), replaces: first.id });
    await drain();
    const fixed = stubCalls[1].prompt;
    expect(fixed).toContain(`${FIX_PREFIX} (the last one got these wrong): Show their real age`);
    expect(fixed).toContain('"My beard is greyer than that"');
    expect(fixed.indexOf(FIX_PREFIX)).toBeLessThan(fixed.indexOf(REALISM));
    const second = (await made(shot.id))[1];
    expect(second.final_prompt).toBe(fixed);

    // Any later photo of this person: a lesson.
    const other = await galleryWithShot();
    await api('PATCH', `/api/shots/${other.shot.id}`, { primary_photo_id: p1 });
    let later = (await api('POST', `/api/shots/${other.shot.id}/plan`, { engineIds: ['stub'] })).json.plans[0].finalPrompt;
    expect(later).toContain(`${LESSONS_PREFIX} (avoid these mistakes): Show their real age`);
    expect(later).not.toContain(FIX_PREFIX);

    // Lessons are listed per person and can be switched off or deleted.
    const lessons = (await api('GET', '/api/people/00000000-0000-4000-8000-000000000001/lessons')).json.lessons;
    expect(lessons).toHaveLength(1);
    expect(lessons[0]).toMatchObject({ active: true, reasons: ['age', 'skin'], shot_name: shot.name });
    expect(lessons[0].image_url).toBeTruthy();
    expect(lessons[0].blob_key).toBeUndefined();
    expect((await api('PATCH', `/api/feedback/${lessons[0].id}`, { active: 'no' })).status).toBe(400);
    expect((await api('PATCH', `/api/feedback/${lessons[0].id}`, { active: false })).json.feedback.active).toBe(false);
    later = (await api('POST', `/api/shots/${other.shot.id}/plan`, { engineIds: ['stub'] })).json.plans[0].finalPrompt;
    expect(later).not.toContain(LESSONS_PREFIX);
    await api('PATCH', `/api/feedback/${lessons[0].id}`, { active: true });
    expect((await api('DELETE', `/api/feedback/${lessons[0].id}`)).status).toBe(200);
    expect((await api('GET', '/api/people/00000000-0000-4000-8000-000000000001/lessons')).json.lessons).toHaveLength(0);
    later = (await api('POST', `/api/shots/${other.shot.id}/plan`, { engineIds: ['stub'] })).json.plans[0].finalPrompt;
    expect(later).not.toContain(LESSONS_PREFIX);
  });

  it('no-person shots get no lessons about the person', async () => {
    const [p1] = await approvedActivePhotos(1);
    const { shot } = await galleryWithShot();
    await api('PATCH', `/api/shots/${shot.id}`, { primary_photo_id: p1 });
    await api('POST', `/api/shots/${shot.id}/generate`, { engineIds: ['stub'], clientKey: key() });
    await drain();
    const [first] = await made(shot.id);
    await api('POST', `/api/candidates/${first.id}/feedback`, { reasons: ['age'] });
    const empty = await galleryWithShot({ kind: 'no_person' });
    expect(empty.shot.kind).toBe('no_person');
    const p = (await api('POST', `/api/shots/${empty.shot.id}/plan`, { engineIds: ['stub'] })).json.plans[0].finalPrompt;
    expect(p).not.toContain(LESSONS_PREFIX);
  });
});
