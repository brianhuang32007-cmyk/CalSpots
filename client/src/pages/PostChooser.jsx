import { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import AppShell from '../components/AppShell.jsx';
import { PostOptions } from '../components/posts/PostButton.jsx';
import '../styles/posts.css';

/**
 * /post: choose what to post. Old links that carry a spot-only query (the group chat's
 * "Post a new spot", /post?shareTo=…) go straight to the spot form.
 */
export default function PostChooser() {
  const { search } = useLocation();
  useEffect(() => { document.title = 'Post · CalSpots'; }, []);
  if (new URLSearchParams(search).has('shareTo')) return <Navigate to={`/post/spot${search}`} replace />;
  return (
    <AppShell>
      <div className="container container--narrow post-choose">
        <header className="stack-2">
          <h1 className="display-28">What do you want to post?</h1>
          <p className="body-14 secondary">Spots go on the map for everyone. Threads go to Discussion.</p>
        </header>
        <nav className="post-options post-options--page" aria-label="Post">
          <PostOptions />
        </nav>
      </div>
    </AppShell>
  );
}
