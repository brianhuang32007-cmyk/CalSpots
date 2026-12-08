import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import { Segmented } from '../components/settings/ui.jsx';
import PostsTab from '../components/saved/PostsTab.jsx';
import SpotsTab from '../components/saved/SpotsTab.jsx';
import { api } from '../lib/api.js';
import '../styles/saved.css';

const TABS = ['spots', 'posts'];

/** Everything the student saved: study spots (with notes and collections) and Discussion posts and comments. */
export default function Saved() {
  const [params, setParams] = useSearchParams();
  const tab = TABS.includes(params.get('tab')) ? params.get('tab') : 'spots';
  const [counts, setCounts] = useState(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => { document.title = 'Saved · CalSpots'; }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    api('/saves/counts', { signal: ctrl.signal })
      .then((c) => { setCounts({ spots: c.spots, posts: (c.posts || 0) + (c.comments || 0) }); })
      .catch((err) => { if (err.name !== 'AbortError') setFailed(true); });
    return () => ctrl.abort();
  }, []);

  const onCount = useCallback((kind, delta) => {
    setCounts((c) => (c ? { ...c, [kind === 'spot' ? 'spots' : 'posts']: Math.max(0, c[kind === 'spot' ? 'spots' : 'posts'] + delta) } : c));
  }, []);
  const label = (name, n) => (n == null ? name : <>{name}<span className="sav-tabcount"> {n}</span></>);
  const choose = (t) => setParams(t === 'spots' ? {} : { tab: t }, { replace: true });

  return (
    <AppShell>
      <div className="container sav">
        <header className="sav-head">
          <h1 className="display-28">Saved</h1>
          <p className="body-14 secondary">Spots, posts and comments you want to come back to. Notes and collections are only visible to you until you share a collection.</p>
        </header>
        <div className="sav-tabs">
          <Segmented name="sav-tab" value={tab} labelledBy="sav-tab-label" onChange={choose}
            options={[{ value: 'spots', label: label('Study spots', counts?.spots) }, { value: 'posts', label: label('Posts', counts?.posts) }]} />
          <span id="sav-tab-label" className="visually-hidden">Saved lists</span>
        </div>
        {failed && !counts && <p className="body-14 secondary">Counts didn’t load. The lists below still work.</p>}
        {tab === 'spots' ? <SpotsTab total={counts?.spots ?? 1} onCount={onCount} /> : <PostsTab total={counts?.posts ?? 1} onCount={onCount} />}
      </div>
    </AppShell>
  );
}
