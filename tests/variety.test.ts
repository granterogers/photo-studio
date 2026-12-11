import { describe, expect, it } from 'vitest';
import { assemblePrompt } from '../server/generation/builder';
import { explain, lastError } from '../server/localai/real';
import { ONE_OF_YOU, ONE_OF_YOU_ALONE } from '../shared/looks';
import { planFromPrompt } from '../shared/promptPlan';
import { YOGA_POSES, forPhoto } from '../shared/variety';

describe('a prompt about a set of photos', () => {
  it('sends each photo its own share: one yoga pose each, never "each one in a different…"', () => {
    const plan = planFromPrompt('I Want 6 photos of me, each one in a different yoga posture.\n\nKeep me hair and beard trim');
    expect(plan.name).toBe('Me in different yoga postures');
    expect(plan.shots).toHaveLength(6);
    const prompts = plan.shots.map((s) => s.prompt);
    expect(new Set(prompts).size).toBe(6);
    for (const [i, p] of prompts.entries()) {
      expect(p).not.toMatch(/each one|different/i);
      expect(p.startsWith('Me in a yoga posture.')).toBe(true);
      expect(p).toContain(YOGA_POSES[i].split(':')[0]);
      expect(p.endsWith('\n\nKeep me hair and beard trim')).toBe(true);
    }
  });

  it('varies poses, and leaves alone what it has no list for', () => {
    expect(forPhoto('Me in various poses on a beach', 1)).toMatch(/^Me in a pose on a beach\. Pose for this photo: sitting on a low wall/);
    expect(forPhoto('Me in different places around Lisbon', 0)).toBe('Me in a place around Lisbon');
    expect(forPhoto('Me wearing different outfits at a market', 0)).toBe('Me wearing an outfit at a market');
  });

  it('keeps "each" when it is about the picture, not the set', () => {
    const t = 'Me and my friends hugging each other at a cafe, holding a cup in each hand';
    expect(forPhoto(t, 0)).toBe(t);
  });
});

describe('the one-photo line', () => {
  const base = { kind: 'portrait' as const, mode: 'new_scene' as const, likeness: null, galleryPrompt: '', adapter: '', referenceCount: 0, triggerWord: 'zxq' };
  it('asks for nobody else unless the prompt brings other people in, and comes before your words', () => {
    const alone = assemblePrompt({ ...base, shotPrompt: 'Me in a yoga posture on a terrace.' });
    expect(alone.split('\n\n')[1]).toBe(ONE_OF_YOU_ALONE);
    expect(assemblePrompt({ ...base, shotPrompt: 'Me leading a yoga class with students.' })).toContain(ONE_OF_YOU);
    expect(assemblePrompt({ ...base, kind: 'no_person', shotPrompt: 'An empty terrace.' })).not.toMatch(/exactly once/);
  });
});

describe('when the image AI on this PC crashes', () => {
  it('finds the reason in its log, not a line of the crash dump', () => {
    const log = [
      'Generating 1/9',
      'Windows fatal exception: access violation',
      '',
      'Thread 0x00001a2c (most recent call first):',
      '  File "C:\\toolkit\\run.py", line 88 in generate',
      '00007FF824C0569A00007FF824C05610 KERNELBASE.dll!RaiseException [<unknown file> @ <unknown line number>]',
    ].join('\n');
    const why = lastError(log)!;
    expect(why).toBe('Windows fatal exception: access violation');
    expect(explain(why)).toMatch(/^It crashed inside the graphics software; Photo Studio restarts it/);
    expect(lastError('00007FF824C0569A KERNELBASE.dll!RaiseException [<unknown file> @ <unknown line number>]')).toBeNull();
  });
});
