import { useSearchParams } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import { isOn } from '../lib/features.js';
import SpotForm from '../components/spots/SpotForm.jsx';

/**
 * /post/spot: the step-by-step "Post a spot" form (components/spots/SpotForm.jsx).
 * ?shareTo=<groupId> (from a group chat's "Can't find it? Post a new spot"): after posting, the spot is shared into
 * that chat and the chat opens again.
 */
export default function PostSpot() {
  const [params] = useSearchParams();
  const shareTo = isOn('groups') && /^[a-f0-9]{24}$/i.test(params.get('shareTo') || '') ? params.get('shareTo') : null;
  // /post/spot?lat=&lng=&place= (from the Map's "Add a spot here"): the pin starts at that point.
  const lat = Number(params.get('lat'));
  const lng = Number(params.get('lng'));
  const initialPos = params.has('lat') && params.has('lng') && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180
    ? { lat, lng, placeName: (params.get('place') || '').slice(0, 120) }
    : null;
  return (
    <AppShell>
      <div className="container container--narrow">
        <SpotForm mode="create" shareTo={shareTo} initialPos={initialPos} />
      </div>
    </AppShell>
  );
}
