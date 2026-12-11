import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Check, Plus, X } from 'lucide-react';
import AppShell from '../components/AppShell.jsx';
import { EmptyState, ErrorState } from '../components/States.jsx';
import { Segmented } from '../components/settings/ui.jsx';
import ThreadCard, { ThreadSkeleton } from '../components/posts/ThreadCard.jsx';
import TagInput from '../components/posts/TagInput.jsx';
import { TOPICS, TOPIC_LABEL, threadsApi, threadsPath } from '../components/posts/postsApi.js';
import { cached } from '../lib/api.js';
import '../styles/posts.css';

const SORTS = [
  { value: 'hot', label: 'Hot' },
  { value: 'new', label: 'New' },
  { value: 'top', label: 'Top' },
];

/** Threads for the current filters, a page at a time. */
function useThreads({ topic, classTag, sort }) {
  const first = threadsPath({ topic, classTag, sort });
  const hit = cached(first);
  const [state, setState] = useState(() => (hit ? { status: 'ready', threads: hit.threads || [], next: hit.nextCursor || null } : { status: 'loading', threads: [], next: null }));
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState('idle'); // 'idle' | 'loading' | 'error'
  const key = useRef(first);

  useEffect(() => {
    key.current = first;
    const ctrl = new AbortController();
    const c = cached(first);
    // Switching filters keeps the current list (dimmed) until the next one arrives.
    setState((s) => (c ? { status: 'ready', threads: c.threads || [], next: c.nextCursor || null } : { ...s, status: s.threads.length ? 'refreshing' : 'loading' }));
    setMore('idle');
    threadsApi.list({ topic, classTag, sort }, ctrl.signal)
      .then((d) => setState({ status: 'ready', threads: d.threads || [], next: d.nextCursor || null }))
      .catch((err) => {
        if (err.name === 'AbortError') return;
        setState((s) => (cached(first) ? { ...s, status: 'ready' } : { status: 'error', threads: [], next: null, error: err.message }));
      });
    return () => ctrl.abort();
  }, [first, topic, classTag, sort, attempt]);

  const loadMore = useCallback(async () => {
    if (!state.next || more === 'loading') return;
    const k = key.current;
    setMore('loading');
    try {
      const d = await threadsApi.list({ topic, classTag, sort, cursor: state.next });
      if (key.current !== k) return;
      setState((s) => {
        const seen = new Set(s.threads.map((t) => t.id));
        return { ...s, threads: [...s.threads, ...(d.threads || []).filter((t) => !seen.has(t.id))], next: d.nextCursor || null };
      });
      setMore('idle');
    } catch {
      if (key.current === k) setMore('error');
    }
  }, [state.next, more, topic, classTag, sort]);

  return { ...state, more, loadMore, retry: () => setAttempt((n) => n + 1) };
}

export default function Discussion() {
  const [params, setParams] = useSearchParams();
  const topic = TOPIC_LABEL[params.get('topic')] ? params.get('topic') : '';
  const classTag = (params.get('class') || '').slice(0, 24);
  const sort = SORTS.some((s) => s.value === params.get('sort')) ? params.get('sort') : 'hot';
  const [tagDraft, setTagDraft] = useState('');
  const data = useThreads({ topic, classTag, sort });
  const sentinel = useRef(null);
  const sortLabel = useId();
  const tagId = useId();

  useEffect(() => { document.title = 'Discussion · CalSpots'; }, []);
  // Phones scroll the topic chips sideways: keep the chosen one in view.
  const topicsRef = useRef(null);
  useEffect(() => {
    const row = topicsRef.current;
    const chip = row?.querySelector('[aria-pressed="true"]');
    if (row && chip && row.scrollWidth > row.clientWidth) row.scrollTo({ left: Math.max(0, chip.offsetLeft - 16) });
  }, [topic]);

  const setParam = (k, v) => {
    const next = new URLSearchParams(params);
    if (v) next.set(k, v); else next.delete(k);
    setParams(next, { replace: true });
  };
  const pickTag = (t) => { setParam('class', t.trim()); setTagDraft(''); };

  // Infinite load: the next page starts loading as the end of the list comes near.
  const { next, more, loadMore } = data;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !next || more !== 'idle' || !('IntersectionObserver' in window)) return undefined;
    const io = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) loadMore(); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [next, more, loadMore]);

  const filtered = !!topic || !!classTag;
  const clearFilters = () => {
    const nextP = new URLSearchParams(params);
    nextP.delete('topic');
    nextP.delete('class');
    setParams(nextP, { replace: true });
  };

  return (
    <AppShell>
      <div className="container disc">
        <header className="disc__head">
          <div className="stack-1">
            <h1 className="display-28">Discussion</h1>
            <p className="body-14 secondary">Ask where to study, compare spots and find people for your class.</p>
          </div>
          <Link to="/post/thread" className="btn btn--secondary disc__new">
            <Plus aria-hidden="true" />
            New thread
          </Link>
        </header>

        <div className="disc__controls">
          <div className="disc__topics" role="group" aria-label="Topic" ref={topicsRef}>
            <button type="button" className="pill" aria-pressed={!topic} onClick={() => setParam('topic', '')}>
              <Check className="pill__check" aria-hidden="true" />All
            </button>
            {TOPICS.map((t) => (
              <button key={t.value} type="button" className="pill" aria-pressed={topic === t.value} onClick={() => setParam('topic', topic === t.value ? '' : t.value)}>
                <Check className="pill__check" aria-hidden="true" />{t.label}
              </button>
            ))}
          </div>
          <div className="disc__row">
            <div className="disc__class">
              <label htmlFor={tagId} className="visually-hidden">Filter by class</label>
              {classTag ? (
                <span className="disc__class-chip">
                  <span className="secondary">Class</span>
                  <span className="medium truncate">{classTag}</span>
                  <button type="button" onClick={() => setParam('class', '')} aria-label={`Remove class filter ${classTag}`}><X aria-hidden="true" /></button>
                </span>
              ) : (
                <TagInput id={tagId} value={tagDraft} onChange={setTagDraft} onPick={pickTag} pickOnEnter placeholder="Filter by class, e.g. CS 61A" enterKeyHint="search" />
              )}
            </div>
            <div className="disc__sort">
              <span id={sortLabel} className="visually-hidden">Sort threads</span>
              <Segmented name="disc-sort" value={sort} options={SORTS} onChange={(v) => setParam('sort', v === 'hot' ? '' : v)} labelledBy={sortLabel} />
            </div>
          </div>
        </div>

        {data.status === 'loading' && <ThreadSkeleton />}
        {data.status === 'error' && <ErrorState title="Threads didn’t load" onRetry={data.retry}>{data.error}</ErrorState>}
        {(data.status === 'ready' || data.status === 'refreshing') && (
          data.threads.length ? (
            <>
              <div className={`tlist ${data.status === 'refreshing' ? 'is-refreshing' : ''}`} aria-busy={data.status === 'refreshing' || undefined}>
                {data.threads.map((t) => (
                  <ThreadCard key={t.id} thread={t} onTopic={(v) => setParam('topic', v)} onTag={(v) => setParam('class', v)} />
                ))}
              </div>
              <div ref={sentinel} className="disc__more">
                {data.next && data.more === 'loading' && <ThreadSkeleton count={1} />}
                {data.next && data.more === 'error' && (
                  <p className="body-14 secondary">More threads didn’t load. <button type="button" className="link-button" onClick={loadMore}>Try again</button></p>
                )}
                {data.next && data.more === 'idle' && (
                  <button type="button" className="btn btn--secondary" onClick={loadMore}>Load more</button>
                )}
                {!data.next && data.threads.length > 8 && <p className="label-12 secondary">That’s every thread{filtered ? ' for these filters' : ''}.</p>}
              </div>
            </>
          ) : filtered ? (
            <EmptyState title="No threads match" action={<button type="button" className="btn btn--secondary" onClick={clearFilters}>Show all threads</button>}>
              {classTag ? `Nobody has posted about ${classTag}${topic ? ` in ${TOPIC_LABEL[topic]}` : ''} yet.` : `Nothing in ${TOPIC_LABEL[topic]} yet.`} Start one and others can answer.
            </EmptyState>
          ) : (
            <EmptyState title="No threads yet" action={<Link to="/post/thread" className="btn btn--primary">Start a thread</Link>}>
              Ask where to study tonight, or share a spot you like.
            </EmptyState>
          )
        )}
      </div>
    </AppShell>
  );
}
