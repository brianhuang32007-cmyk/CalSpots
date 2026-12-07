import { useSearchParams } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import SpotForm from '../components/spots/SpotForm.jsx';

/**
 * /post/spot: the step-by-step "Post a spot" form (components/spots/SpotForm.jsx).
 * ?shareTo=<groupId> (from a group chat's "Can't find it? Post a new spot"): after posting, the spot is shared into
 * that chat and the chat opens again.
 */
export default function PostSpot() {
  const [params] = useSearchParams();
  const shareTo = /^[a-f0-9]{24}$/i.test(params.get('shareTo') || '') ? params.get('shareTo') : null;
  return (
    <AppShell>
      <div className="container container--narrow">
        <SpotForm mode="create" shareTo={shareTo} />
      </div>
    </AppShell>
  );
}
