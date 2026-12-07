// PATCH /api/spots/:id sends only what changed (the spot form's edit mode): nothing else may be filled in.
import { describe, it, expect } from 'vitest';
import { editSpotSchema } from '../src/lib/spotForm.js';

describe('spot edit schema', () => {
  it('keeps a partial edit partial', () => {
    expect(editSpotSchema.parse({ name: 'Moffitt 4th floor' })).toEqual({ name: 'Moffitt 4th floor' });
    expect(editSpotSchema.parse({ hours: null })).toEqual({ hours: null });
  });
  it('still checks what is sent', () => {
    expect(editSpotSchema.safeParse({ photos: [] }).success).toBe(false);
    expect(editSpotSchema.safeParse({ features: ['silent', 'talking'] }).success).toBe(false);
    expect(editSpotSchema.safeParse({ category: 'other' }).success).toBe(false);
  });
});
