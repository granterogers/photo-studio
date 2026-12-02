import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inferFraming } from '../shared/people';
import { planFromPrompt } from '../shared/promptPlan';

describe('a gallery from one prompt', () => {
  it('turns a numbered list into one photo per item, keeping the shared description', () => {
    const plan = planFromPrompt(readFileSync('tests/fixtures/coaching-prompt.txt', 'utf8'));
    expect(plan.fromList).toBe(true);
    expect(plan.name).toBe('Coaching website');
    expect(plan.shots.map((s) => [s.name, s.aspect, s.kind])).toEqual([
      ['about-portrait', 'portrait', 'portrait'],
      ['about-profile-bw', 'portrait', 'portrait'],
      ['work-call', 'landscape', 'portrait'],
      ['pillar-breathe', 'square', 'portrait'],
      ['pillar-move', 'square', 'portrait'],
      ['pillar-restore', 'square', 'portrait'],
      ['pillar-vitality', 'square', 'portrait'],
      ['texture-water', 'landscape', 'no_person'],
    ]);
    expect(plan.shots[1].prompt).toMatch(/^Black and white\. Head and shoulders/);
    expect(plan.shots[0].prompt).toContain('even daylight.');
    expect(plan.galleryPrompt).toContain('No text, watermarks, borders, filters or studio backdrops.');
    // Instructions for a chat assistant are not part of the picture.
    expect(plan.galleryPrompt).not.toMatch(/one at a time|wait for me|8 placeholder photos/);
    expect(plan.dropped).toHaveLength(3);
  });

  it('without a list, makes as many takes on the whole prompt as asked', () => {
    const plan = planFromPrompt('Me walking on a beach at sunrise, wide, relaxed and candid.', 5);
    expect(plan.fromList).toBe(false);
    expect(plan.shots).toHaveLength(5);
    expect(plan.shots.every((s) => s.aspect === 'landscape' && s.kind === 'portrait')).toBe(true);
    expect(planFromPrompt('A misty forest, no people.', 2).shots[0].kind).toBe('no_person');
    expect(planFromPrompt('x', 999).shots).toHaveLength(50);
  });

  it('reads the framing of body shots', () => {
    expect(inferFraming('close-up of my torso, one hand resting on my ribs')).toBe('half-body');
    expect(inferFraming('seen from directly above, me lying on my back')).toBe('full-body');
    expect(inferFraming('me climbing rocks or swimming on a coast')).toBe('full-body');
    expect(inferFraming('head and shoulders in side profile')).toBe('close-up');
  });
});
