import { describe, expect, it } from 'vitest';
import { mergeTags, parseTags } from '../server/localai/toolkit';

describe('automatic photo tags', () => {
  it('reads the vision model answer, however it is worded', () => {
    expect(parseTags('framing: close-up\nangle: front\nexpression: smiling\nlight: indoor')).toEqual(['close-up', 'front', 'natural-smile', 'indoor-light']);
    expect(parseTags('Framing: Waist-up\nAngle: three-quarter view\nExpression: neutral\nLight: outdoors')).toEqual(['half-body', 'three-quarter', 'neutral', 'outdoor-light']);
    expect(parseTags('- framing: full-body (head to toe)\n- angle: side profile')).toEqual(['full-body', 'profile']);
    // It repeated the choices or said nothing useful: nothing is guessed.
    expect(parseTags('framing: close-up | waist-up | full-body\nangle: unknown')).toEqual([]);
    expect(parseTags('')).toEqual([]);
    // All on one line.
    expect(parseTags('framing: waist-up angle: profile expression: smiling light: outdoor')).toEqual(['half-body', 'profile', 'natural-smile', 'outdoor-light']);
  });

  it("adds what it found without replacing a tag you chose", () => {
    expect(mergeTags([], ['close-up', 'front'])).toEqual(['close-up', 'front']);
    // You said waist-up: that stays; the angle it found is added.
    expect(mergeTags(['half-body'], ['close-up', 'profile'])).toEqual(['half-body', 'profile']);
    expect(mergeTags(['front', 'full-body', 'outdoor-light'], ['close-up', 'three-quarter', 'indoor-light', 'neutral'])).toEqual(['front', 'full-body', 'outdoor-light', 'neutral']);
  });
});
