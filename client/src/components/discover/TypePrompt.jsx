import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { CATEGORY_LABELS, CATEGORY_ORDER } from '../../lib/spots.js';
import { migrateCategory } from '@shared/taxonomy.js';
import { api } from '../../lib/api.js';

// Every kind of place from the shared list except Other.
const TYPES = CATEGORY_ORDER.filter((c) => c !== 'other');

/**
 * For students with no history yet: pick the kinds of places they like, saved to their study
 * preferences (the same list as Settings › Profile › Study preferences), then the feed reloads.
 */
export default function TypePrompt({ initial = [], onSaved, onDismiss, toast }) {
  const [picked, setPicked] = useState(() => [...new Set(initial.map(migrateCategory))].filter((t) => TYPES.includes(t)));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const toggle = (t) => setPicked((p) => (p.includes(t) ? p.filter((x) => x !== t) : [...p, t]));

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const d = await api('/me/profile', { method: 'PATCH', body: { study: { spotTypes: picked } } });
      toast?.('Saved. Your feed now leans toward those places.');
      onSaved(d.user);
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <section className="tprompt" aria-labelledby="tprompt-title">
      <div className="tprompt__head">
        <div className="stack-1">
          <h2 id="tprompt-title" className="tprompt__title">Pick a few kinds of places you like</h2>
          <p className="body-14 secondary">We’ll show more of them. You can change this later in Settings.</p>
        </div>
        <button type="button" className="icon-btn tprompt__close" aria-label="Not now" title="Not now" onClick={onDismiss}>
          <X aria-hidden="true" />
        </button>
      </div>
      <div className="pill-group">
        {TYPES.map((t) => (
          <button key={t} type="button" className="pill" aria-pressed={picked.includes(t)} onClick={() => toggle(t)}>
            <Check className="pill__check" aria-hidden="true" />
            {CATEGORY_LABELS[t]}
          </button>
        ))}
      </div>
      {error && <p className="field__hint field__hint--error" role="alert">{error}</p>}
      <div className="row wrap">
        <button type="button" className="btn btn--primary btn--sm" disabled={!picked.length || saving} aria-busy={saving || undefined} onClick={save}>
          {saving ? 'Saving…' : 'Save and refresh'}
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onDismiss}>Not now</button>
      </div>
    </section>
  );
}
