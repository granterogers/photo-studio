import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { inferFraming } from '../shared/people';
import { countIn, planFromPrompt } from '../shared/promptPlan';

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

  it('"2 photos of me doing yoga" keeps "me doing yoga"; "6 photographs" counts', () => {
    expect(planFromPrompt('2 photos of me doing yoga').shots.map((s) => s.prompt)).toEqual(['Me doing yoga', 'Me doing yoga']);
    expect(planFromPrompt('6 photographs of me on a beach').shots).toHaveLength(6);
  });

  it('without a list, makes as many takes on the whole prompt as asked', () => {
    const plan = planFromPrompt('Me walking on a beach at sunrise, wide, relaxed and candid.', 5);
    expect(plan.fromList).toBe(false);
    expect(plan.shots).toHaveLength(5);
    expect(plan.shots.every((s) => s.aspect === 'landscape' && s.kind === 'portrait')).toBe(true);
    expect(planFromPrompt('A misty forest, no people.', 2).shots[0].kind).toBe('no_person');
    expect(planFromPrompt('x', 999).shots).toHaveLength(50);
  });

  it('names the gallery after the picture, not the request, and never leaves it hanging', () => {
    expect(planFromPrompt('Give me 7 photos of me in a sunlit olive grove doing slow yoga at golden hour.').name).toBe('Me in a sunlit olive grove doing slow yoga');
    expect(planFromPrompt('6 images of me in different yoga poses on a beach').name).toBe('Me in different yoga poses on a beach');
    expect(planFromPrompt('I want 6 photos. Me reading on a train by the window with a coffee and a book.').name).toBe('Me reading on a train by the window');
    expect(planFromPrompt('Me at a cafe').name).toBe('Me at a cafe');
    for (const t of ['Give me 7 photos of me in the old town of Lisbon at dusk with friends', 'A quiet morning at the lake with a dog and a red canoe']) {
      expect(planFromPrompt(t).name).not.toMatch(/\b(in|of|the|a|with|and)$/i);
    }
  });

  it('makes as many photos as the prompt asks for, and sends each one the picture without the count', () => {
    const text = '6 photos of me in different yoga poses, each one wearing different clothes\n\nKeep the clothing and settings natural.';
    const plan = planFromPrompt(text);
    expect(plan.asked).toBe(6);
    expect(plan.shots).toHaveLength(6);
    expect(plan.shots[0].prompt.startsWith('Me in a yoga pose wearing an outfit. Yoga pose for this photo: tree pose')).toBe(true);
    expect(plan.shots[0].prompt).not.toMatch(/6 photos/);
    expect(plan.shots[0].prompt).toContain('Keep the clothing and settings natural.');
    // Your own choice wins; with neither, one.
    expect(planFromPrompt(text, 2).shots).toHaveLength(2);
    expect(planFromPrompt('Me on a beach at sunrise.').shots).toHaveLength(1);
    expect(countIn('I need six images of me running')).toBe(6);
    expect(countIn('Make 12 placeholder photos for my site')).toBe(12);
    expect(countIn('Me holding 2 cups of coffee')).toBeNull();
    // A numbered list is still one photo per item, whatever the prompt says.
    expect(planFromPrompt('I need 8 photos.\n1. At a desk\n2. On a beach').shots).toHaveLength(2);
  });

  it('reads the framing of body shots', () => {
    expect(inferFraming('close-up of my torso, one hand resting on my ribs')).toBe('half-body');
    expect(inferFraming('seen from directly above, me lying on my back')).toBe('full-body');
    expect(inferFraming('me climbing rocks or swimming on a coast')).toBe('full-body');
    expect(inferFraming('head and shoulders in side profile')).toBe('close-up');
  });
});
