import { useId, useState } from 'react';
import { Check, Star, StarHalf } from 'lucide-react';
import PhotoUploader from '../posts/PhotoUploader.jsx';
import { CategoryIcon } from '../../lib/categoryIcons.jsx';
import { CATEGORIES, CATEGORY_OTHER_MAX, CATEGORY_OTHER_PROMPT, FEATURES, toggleFeature } from '../../lib/spots.js';
import { isOn } from '../../lib/features.js';
import { DESCRIPTION_MAX, MAX_PHOTOS, NAME_MAX, REVIEW_MAX, suggestedName } from './spotDraft.js';

const Hint = ({ id, error, children }) => (
  <p id={id} className={`field__hint ${error ? 'field__hint--error' : ''}`} role={error ? 'alert' : undefined}>{error || children}</p>
);

/** Step 2: 1–8 photos. Uploading, cropping, reordering and Set as cover come from the shared PhotoUploader. */
export function PhotosStep({ items, setItems, errors }) {
  return (
    <div className="sf-step__body sf-photos" data-field="photos">
      <p className="body-14 secondary">Show the seating, the outlets and the view. Avoid photos with people’s faces.</p>
      <PhotoUploader kind="spot" max={MAX_PHOTOS} items={items} setItems={setItems} label="Spot photos" describedBy="sf-photos-hint" />
      <Hint id="sf-photos-hint" error={errors.photos}>
        {items.length
          ? `${items.length} of ${MAX_PHOTOS}. The first photo is the cover: drag to reorder, or use a photo’s menu to set the cover, crop or rotate.`
          : `At least 1, up to ${MAX_PHOTOS}. JPG, PNG, WebP or HEIC, up to 10 MB each. Drop them here, or pick from your library or camera.`}
      </Hint>
      <p className="label-12 secondary">Photos are resized and their location data is removed before they upload.</p>
    </div>
  );
}

/** Step 3: name, kind of place, features, description. */
export function DetailsStep({ draft, set, errors, part = 'all' }) {
  const main = part !== 'extra';
  const extra = part !== 'main';
  const showFeatures = isOn('spotFormSteps') || isOn('spotLabels'); // one-page form: features only show as labels when spotLabels is on
  const suggestion = isOn('nameSuggestion') ? suggestedName(draft) : ''; // off: no name suggested from the chosen place
  const catId = useId();
  const featId = useId();
  return (
    <div className="sf-step__body">
      {main && <>
      <div className="field" data-field="name">
        <div className="field__label-row">
          <label className="field__label" htmlFor="sf-name">Name</label>
          <span className="label-12 secondary tabular" aria-hidden="true">{draft.name.length}/{NAME_MAX}</span>
        </div>
        <input id="sf-name" className="input" value={draft.name} maxLength={NAME_MAX} autoComplete="off" enterKeyHint="next"
          placeholder={suggestion || 'Moffitt 4th floor'}
          aria-invalid={errors.name ? 'true' : undefined} aria-describedby="sf-name-hint"
          onChange={(e) => set({ name: e.target.value })} />
        <Hint id="sf-name-hint" error={errors.name}>What students call it, like “Moffitt 4th floor” or “Strada back patio”.</Hint>
        {!draft.name.trim() && suggestion && (
          <button type="button" className="btn btn--ghost btn--sm sf-suggest" onClick={() => set({ name: suggestion })}>
            Use “{suggestion}”
          </button>
        )}
      </div>

      <fieldset className="sf-group" data-field="category" aria-describedby={errors.category ? `${catId}-err` : undefined}>
        <legend className="field__label">Kind of place</legend>
        <div className="pill-group">
          {CATEGORIES.map((c) => (
            <label key={c.key} className="pill-choice">
              <input type="radio" name="sf-category" value={c.key} checked={draft.category === c.key} onChange={() => set({ category: c.key })} />
              <span className="pill"><CategoryIcon category={c.key} size={14} />{c.label}</span>
            </label>
          ))}
        </div>
        {errors.category && <Hint id={`${catId}-err`} error={errors.category} />}
      </fieldset>

      {draft.category === 'other' && (
        <div className="field" data-field="categoryOther">
          <label className="field__label" htmlFor="sf-other">{CATEGORY_OTHER_PROMPT}</label>
          <input id="sf-other" className="input" value={draft.categoryOther} maxLength={CATEGORY_OTHER_MAX} autoComplete="off" placeholder="Bookstore"
            aria-invalid={errors.categoryOther ? 'true' : undefined} aria-describedby="sf-other-hint"
            onChange={(e) => set({ categoryOther: e.target.value })} />
          <Hint id="sf-other-hint" error={errors.categoryOther}>A word or two, like “Bookstore” or “Church hall”.</Hint>
        </div>
      )}

      </>}
      {extra && <>
      {showFeatures && <fieldset className="sf-group" data-field="features" aria-describedby={`${featId}-hint`}>
        <legend className="field__label">Features <span className="secondary">(optional)</span></legend>
        <div className="pill-group">
          {FEATURES.map((f) => (
            <button key={f.key} type="button" className="pill" aria-pressed={draft.features.includes(f.key)} onClick={() => set({ features: toggleFeature(draft.features, f.key) })}>
              <Check className="pill__check" aria-hidden="true" />
              {f.label}
            </button>
          ))}
        </div>
        <Hint id={`${featId}-hint`} error={errors.features}>Silent and Talking allowed can’t both be on: picking one turns the other off.</Hint>
      </fieldset>}

      <div className="field" data-field="description">
        <div className="field__label-row">
          <label className="field__label" htmlFor="sf-desc">Description <span className="secondary">(optional)</span></label>
          <span className="label-12 secondary tabular" aria-hidden="true">{draft.description.length}/{DESCRIPTION_MAX}</span>
        </div>
        <textarea id="sf-desc" className="textarea" rows={4} maxLength={DESCRIPTION_MAX} value={draft.description}
          placeholder="What should people know? Best seats, when it gets busy, tips."
          aria-invalid={errors.description ? 'true' : undefined} aria-describedby="sf-desc-hint"
          onChange={(e) => set({ description: e.target.value })} />
        <Hint id="sf-desc-hint" error={errors.description}>
          <span className="visually-hidden">{draft.description.length} of {DESCRIPTION_MAX} characters.</span>
        </Hint>
      </div>
      </>}
    </div>
  );
}

const STAR_WORDS = ['', 'Not great', 'Okay', 'Good', 'Really good', 'One of the best'];
const starText = (v) => (v ? `${v} out of 5 stars` : 'No rating yet');

/** 1–5 stars as a radio group: arrow keys move, a second tap on the same star clears it. */
function WholeStarPicker({ value, onChange, labelledBy, invalid }) {
  const name = useId();
  return (
    <div className="sf-stars" role="radiogroup" aria-labelledby={labelledBy} aria-invalid={invalid || undefined}>
      {[1, 2, 3, 4, 5].map((n) => (
        <label key={n} className={`sf-star ${n <= value ? 'is-on' : ''}`}>
          <input type="radio" name={name} value={n} checked={value === n} onChange={() => onChange(n)} onClick={() => { if (value === n) onChange(0); }} />
          <Star aria-hidden="true" />
          <span className="visually-hidden">{n} {n === 1 ? 'star' : 'stars'}, {STAR_WORDS[n]}</span>
        </label>
      ))}
      <span className="sf-stars__word label-13" aria-hidden="true">{STAR_WORDS[value] || 'Tap a star'}</span>
    </div>
  );
}

/**
 * 1-5 stars in half steps, one slider. Mouse and touch: the left half of a star picks x.5, the right half picks x,
 * and picking the value already chosen clears it. Keyboard: arrows step by 0.5, Home is 1, End is 5, Backspace clears.
 */
function HalfStarPicker({ value, onChange, labelledBy, invalid }) {
  const [hover, setHover] = useState(null);
  const shown = hover ?? value;
  const at = (e) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = Math.min(Math.max(e.clientX - box.left, 0), box.width - 0.01);
    return Math.floor((x / box.width) * 10) / 2 + 0.5;
  };
  const pick = (v) => onChange(v === value ? 0 : v);
  const onKeyDown = (e) => {
    const next = {
      ArrowRight: Math.min(5, (value || 0.5) + 0.5), ArrowUp: Math.min(5, (value || 0.5) + 0.5),
      ArrowLeft: Math.max(1, (value || 1.5) - 0.5), ArrowDown: Math.max(1, (value || 1.5) - 0.5),
      Home: 1, End: 5, Backspace: 0, Delete: 0,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    onChange(next);
  };
  return (
    <div className="sf-stars sf-stars--half" aria-invalid={invalid || undefined}>
      <div
        className="sf-stars__track"
        role="slider"
        tabIndex={0}
        aria-labelledby={labelledBy}
        aria-valuemin={1}
        aria-valuemax={5}
        aria-valuenow={value || undefined}
        aria-valuetext={starText(value)}
        aria-invalid={invalid || undefined}
        onKeyDown={onKeyDown}
        onClick={(e) => pick(at(e))}
        onPointerMove={(e) => { if (e.pointerType === 'mouse') setHover(at(e)); }}
        onPointerLeave={() => setHover(null)}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <span key={n} className={`sf-star ${n <= shown ? 'is-on' : ''}`} aria-hidden="true">
            {n - 0.5 === shown
              ? <span className="sf-star__half"><Star className="is-empty" /><StarHalf /></span>
              : <Star className={n <= shown ? '' : 'is-empty'} />}
          </span>
        ))}
      </div>
      <span className="sf-stars__word label-13" aria-live="polite">
        {value ? <><span className="medium">{value}</span> · {STAR_WORDS[Math.round(value)]}</> : 'Tap a star'}
      </span>
    </div>
  );
}

/** The rating picker: whole stars, or half-star steps while features.js halfStars is on. */
export function StarPicker(props) {
  return isOn('halfStars') ? <HalfStarPicker {...props} /> : <WholeStarPicker {...props} />;
}

/** Step 5: the poster's own review (optional). */
export function ReviewStep({ draft, set, errors }) {
  return (
    <div className="sf-step__body" data-field="review">
      <p className="body-16">Be the first to review it.</p>
      <div className="stack-2">
        <p className="field__label" id="sf-rating-label">Your rating</p>
        <StarPicker value={draft.rating} onChange={(rating) => set({ rating, reviewSkipped: false })} labelledBy="sf-rating-label" invalid={!!errors.review && !draft.rating} />
      </div>
      <div className="field">
        <div className="field__label-row">
          <label className="field__label" htmlFor="sf-review">Short review <span className="secondary">(optional)</span></label>
          <span className="label-12 secondary tabular" aria-hidden="true">{draft.reviewText.length}/{REVIEW_MAX}</span>
        </div>
        <textarea id="sf-review" className="textarea" rows={4} maxLength={REVIEW_MAX} value={draft.reviewText}
          placeholder="How was it to study here?"
          aria-invalid={errors.review ? 'true' : undefined} aria-describedby="sf-review-hint"
          onChange={(e) => set({ reviewText: e.target.value, reviewSkipped: false })} />
        <Hint id="sf-review-hint" error={errors.review}>It shows on the spot with your name.</Hint>
      </div>
      {(draft.rating > 0 || draft.reviewText) && (
        <button type="button" className="btn btn--ghost btn--sm sf-clear" onClick={() => set({ rating: 0, reviewText: '' })}>Clear my review</button>
      )}
    </div>
  );
}
