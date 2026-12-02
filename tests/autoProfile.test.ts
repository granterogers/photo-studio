import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SELF_PERSON_ID } from '../shared/people';
import { loadConfig } from '../server/config';
import { db } from '../server/db/pool';
import { autoProfile } from '../server/library/autoProfile';
import { api, approvedActivePhotos, reset, setup } from './helpers';

const profile = async () => (await db().query('select profile, profile_auto from studio.people where id = $1', [SELF_PERSON_ID])).rows[0];

beforeAll(async () => {
  process.env.PROFILE_DESCRIBER = 'fake'; // never calls a provider
  loadConfig();
  await setup();
});
beforeEach(reset);
afterAll(() => {
  process.env.PROFILE_DESCRIBER = 'off';
  loadConfig();
});

describe('the face-and-body profile writes itself', () => {
  it('waits for an OpenAI or Google key and a few approved photos', async () => {
    await approvedActivePhotos(3);
    expect(await autoProfile(SELF_PERSON_ID)).toBeNull(); // no key
    await api('POST', '/api/keys/bfl', { key: 'bfl-test-key-123' });
    expect(await autoProfile(SELF_PERSON_ID)).toBeNull(); // that provider can't read photos
    const people = (await api('GET', '/api/people')).json.people;
    expect(people[0].auto_profile_provider).toBeNull();
  });

  it('fills in the empty fields once, keeps anything typed by hand, and records the cost', async () => {
    await api('POST', '/api/keys/openai', { key: 'sk-test-not-a-real-key' });
    await approvedActivePhotos(2);
    expect(await autoProfile(SELF_PERSON_ID)).toBeNull(); // only 2 photos
    await approvedActivePhotos(2, 10);
    await api('PATCH', `/api/people/${SELF_PERSON_ID}`, { profile: { hair: 'shaved head' } });

    const filled = await autoProfile(SELF_PERSON_ID);
    expect(filled).toMatchObject({ gender: 'man', age: 'late 40s', build: 'lean, athletic build', hair: 'shaved head' });
    expect(filled).not.toHaveProperty('posture'); // "unknown" is left empty
    const p = await profile();
    expect(p.profile.hair).toBe('shaved head');
    expect(p.profile_auto).toMatchObject({ status: 'done', provider: 'openai', photos: 4 });
    const spend = (await db().query(`select engine_id, is_estimate, cost_usd from studio.spend_ledger`)).rows;
    expect(spend).toEqual([expect.objectContaining({ engine_id: 'openai-describe', is_estimate: true })]);

    // Once only, unless asked again.
    expect(await autoProfile(SELF_PERSON_ID)).toBeNull();
    const again = await api('POST', `/api/people/${SELF_PERSON_ID}/auto-profile`);
    expect(again.json.person.profile_auto.status).toBe('done');
    expect((await db().query(`select 1 from studio.spend_ledger`)).rowCount).toBe(2);
    // It goes into every prompt.
    expect(again.json.person.profile_sentence).toMatch(/^man, late 40s, tall, lean, athletic build; oval face/);
  });

  it('stays within the monthly spending cap', async () => {
    await api('POST', '/api/keys/openai', { key: 'sk-test-not-a-real-key' });
    await approvedActivePhotos(3);
    await db().query('update studio.app_settings set monthly_cap_usd = 0');
    expect(await autoProfile(SELF_PERSON_ID)).toBeNull();
    expect((await profile()).profile_auto).toMatchObject({ status: 'skipped' });
    expect((await db().query(`select 1 from studio.spend_ledger`)).rowCount).toBe(0);
  });
});
