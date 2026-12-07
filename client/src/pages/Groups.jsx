import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useMatch, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ArrowLeft, Plus } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import MyGroups from '../components/groups/MyGroups.jsx';
import Discover from '../components/groups/Discover.jsx';
import Invites from '../components/groups/Invites.jsx';
import GroupInfo from '../components/groups/GroupInfo.jsx';
import GroupPreview from '../components/groups/GroupPreview.jsx';
import ChatSlot from '../components/groups/ChatSlot.jsx';
import { GroupUnavailable, Tabs, useMedia } from '../components/groups/ui.jsx';
import { markGroupRead, useGroupDetail, useInvites } from '../components/groups/groupsStore.js';
import '../styles/groups.css';

const TABS = ['mine', 'discover', 'invites'];
let lastTab = 'mine'; // the list keeps its tab while you open and close groups

/**
 * /groups, /groups/:id and /groups/:id/info.
 * Desktop: the list on the left, the chat in the middle, group info on the right (toggleable).
 * Phones: the list is the page; a chat opens full screen; info is its own screen.
 */
export default function Groups() {
  const { id } = useParams();
  const infoOpen = !!useMatch('/groups/:id/info');
  const narrow = useMedia('(max-width: 768px)');
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const fromUrl = TABS.includes(params.get('tab')) ? params.get('tab') : null;
  const [tab, setTabState] = useState(() => fromUrl || (id ? lastTab : 'mine'));
  const invites = useInvites();

  useEffect(() => { if (fromUrl && fromUrl !== tab) setTabState(fromUrl); }, [fromUrl]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { lastTab = tab; }, [tab]);
  useEffect(() => { if (!id) document.title = 'Groups · CalSpots'; }, [id]);

  const setTab = useCallback((next) => {
    setTabState(next);
    // On /groups the tab lives in the URL (shareable, back button); it's an in-page switch, so no cross-fade.
    if (!id) setParams(next === 'mine' ? {} : { tab: next }, { replace: true, preventScrollReset: true, viewTransition: false });
  }, [id, setParams]);

  const openInfo = () => {
    if (infoOpen) return closeInfo();
    navigate(`/groups/${id}/info`, narrow ? { state: { fromChat: true } } : { replace: true, viewTransition: false });
  };
  const closeInfo = () => {
    if (narrow && location.state?.fromChat) navigate(-1);
    else navigate(`/groups/${id}`, { replace: true, viewTransition: !narrow ? false : undefined });
  };
  const backToList = () => navigate('/groups');

  const received = invites.received?.length || 0;

  return (
    <AppShell flush>
      <div className={`gr ${id ? 'gr--open' : ''} ${infoOpen ? 'gr--info' : ''}`}>
        <aside className="gr-list" aria-label="Your groups">
          <div className="gr-list__head">
            <h1 className="display-28">Groups</h1>
            <Link to="/groups/new" className="btn btn--primary btn--sm gr-new"><Plus aria-hidden="true" />New group</Link>
          </div>
          <Tabs
            label="Groups"
            idPrefix="gr"
            value={tab}
            onChange={setTab}
            tabs={[{ id: 'mine', label: 'My groups' }, { id: 'discover', label: 'Discover' }, { id: 'invites', label: 'Invites', count: received }]}
          />
          <div className="gr-list__panel" role="tabpanel" id={`gr-panel-${tab}`} aria-labelledby={`gr-tab-${tab}`}>
            {tab === 'mine' && <MyGroups activeId={id} onDiscover={() => setTab('discover')} />}
            {tab === 'discover' && <Discover activeId={id} />}
            {tab === 'invites' && <Invites onDiscover={() => setTab('discover')} />}
          </div>
        </aside>

        <section className="gr-main" aria-label="Chat">
          {id ? (
            <GroupMain key={id} id={id} narrow={narrow} onOpenInfo={openInfo} onBack={backToList} />
          ) : (
            <div className="gr-main__empty">
              <EmptyState title="Pick a group to open its chat" action={<Link to="/groups/new" className="btn btn--secondary">New group</Link>}>
                Or start one for a class, a project team or the people you always end up at Moffitt with.
              </EmptyState>
            </div>
          )}
        </section>

        {id && infoOpen && (
          <aside className="gr-side" aria-label="Group info">
            <GroupInfo id={id} onClose={closeInfo} screen={narrow} />
          </aside>
        )}
      </div>
    </AppShell>
  );
}

function GroupMain({ id, narrow, onOpenInfo, onBack }) {
  const { status, group, error, reload } = useGroupDetail(id);
  const member = !!group?.myMember;

  useEffect(() => { if (group) document.title = `${group.name} · CalSpots`; }, [group?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (member) markGroupRead(id); }, [id, member]);

  if (status === 'loading' && !group) return <ChatSkeleton onBack={onBack} />;
  if (status === 'missing') return <div className="gr-main__state"><BackBar onBack={onBack} /><GroupUnavailable /></div>;
  if (status === 'error' && !group) return <div className="gr-main__state"><BackBar onBack={onBack} /><ErrorState title="This group didn’t load" onRetry={reload}>{error}</ErrorState></div>;
  if (!member) return <GroupPreview group={group} onBack={onBack} />;
  return <ChatSlot group={group} narrow={narrow} onOpenInfo={onOpenInfo} onBack={onBack} />;
}

function BackBar({ onBack }) {
  return <div className="gr-pane-head gr-pane-head--plain"><BackBarButton onBack={onBack} /></div>;
}

function ChatSkeleton({ onBack }) {
  return (
    <div className="gr-chat-skel" aria-busy="true" aria-label="Loading the chat" role="status">
      <div className="gr-pane-head">
        <BackBarButton onBack={onBack} />
        <span className="skeleton gr-chat-skel__av" />
        <span className="gr-chat-skel__lines"><span className="skeleton skeleton--title" style={{ width: '40%' }} /><span className="skeleton skeleton--short" style={{ width: '22%' }} /></span>
      </div>
      <div className="gr-chat-skel__body">
        {[62, 44, 70, 38].map((w, i) => <span key={i} className={`skeleton gr-chat-skel__bubble ${i % 2 ? 'is-mine' : ''}`} style={{ width: `${w}%` }} />)}
      </div>
    </div>
  );
}

function BackBarButton({ onBack }) {
  return <button type="button" className="icon-btn gr-back" onClick={onBack} aria-label="Back to groups"><ArrowLeft aria-hidden="true" /></button>;
}
