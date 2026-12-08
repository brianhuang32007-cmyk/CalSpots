import { z } from 'zod';

const MSG = 'Pick 1 to 5 stars, in half-star steps';

/** A star rating: 1 to 5 in half-star steps (1, 1.5, ... 5). */
export const isStarRating = (n) => typeof n === 'number' && Number.isFinite(n) && n >= 1 && n <= 5 && Number.isInteger(n * 2);

/** Zod field for a star rating. `coerce` accepts numeric strings (form posts). */
export const starRating = ({ coerce = false, required = 'Pick a rating' } = {}) =>
  (coerce ? z.coerce.number({ error: required }) : z.number({ error: required })).refine(isStarRating, MSG);
