import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { LineTabs } from '../tables/ui.jsx';
import ModQueue from './ModQueue.jsx';
import ModPosts from './ModPosts.jsx';
import ModMembers from './ModMembers.jsx';
import ModSettings from './ModSettings.jsx';
import ModTeam from './ModTeam.jsx';
import ModLog from './ModLog.jsx';

const SECTIONS = [
  { id: 'queue', label: 'Queue' },
  { id: 'posts', label: 'Posts' },
  { id: 'people', label: 'People' },
  { id: 'settings', label: 'Settings' },
  { id: 'team', label: 'Moderators' },
  { id: 'log', label: 'Mod log' },
];

/** Mod tools for one Table (moderators only): the section lives in ?section= so links and Back keep it. */
export default function ModTools({ table, onTable }) {
  const [params, setParams] = useSearchParams();
  const section = SECTIONS.some((s) => s.id === params.get('section')) ? params.get('section') : 'queue';
  const [counts, setCounts] = useState({ queue: 0, people: 0 });
  const go = (id) => {
    const next = new URLSearchParams(params);
    if (id === 'queue') next.delete('section'); else next.set('section', id);
    setParams(next, { replace: true, preventScrollReset: true });
  };
  const tabs = SECTIONS.map((s) => ({ ...s, count: counts[s.id] || 0 }));

  return (
    <div className="mod-tools">
      <LineTabs tabs={tabs} value={section} onChange={go} label="Mod tools sections" idPrefix="mod" />
      <div id={`mod-panel-${section}`} role="tabpanel" aria-labelledby={`mod-tab-${section}`} className="mod-tools__panel">
        {section === 'queue' && <ModQueue table={table} onCount={(n) => setCounts((c) => ({ ...c, queue: n }))} onRequests={(n) => setCounts((c) => ({ ...c, people: n }))} />}
        {section === 'posts' && <ModPosts table={table} />}
        {section === 'people' && <ModMembers table={table} onRequestsChange={(n) => setCounts((c) => ({ ...c, people: n }))} />}
        {section === 'settings' && <ModSettings table={table} onTable={onTable} />}
        {section === 'team' && <ModTeam table={table} onTable={onTable} />}
        {section === 'log' && <ModLog table={table} />}
      </div>
    </div>
  );
}
