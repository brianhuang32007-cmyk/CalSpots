import { Navigate, Outlet, Route, createBrowserRouter, createRoutesFromElements, useParams } from 'react-router-dom';
import { ProtectedRoute, PublicOnlyRoute } from './auth/AuthContext.jsx';
import Landing from './pages/Landing.jsx';
import LandingSimple from './pages/LandingSimple.jsx';
import SignIn from './pages/SignIn.jsx';
import SignUp from './pages/SignUp.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Home from './pages/Home.jsx';
import PublicProfile from './pages/PublicProfile.jsx';
import { GuidelinesPage, HelpPage, PrivacyPage, ShortcutsPage, TermsPage, WhatsNewPage } from './pages/InfoPages.jsx';
import { ComingNext, DevInbox, NotFound } from './pages/Account.jsx';
import Search from './pages/Search.jsx';
import Saved from './pages/Saved.jsx';
import CollectionPage from './pages/CollectionPage.jsx';
import Friends from './pages/Friends.jsx';
import Groups from './pages/Groups.jsx';
import GroupsNew from './pages/GroupsNew.jsx';
import GroupsJoin from './pages/GroupsJoin.jsx';
import PostSpot from './pages/PostSpot.jsx';
import PostSpotEdit from './pages/PostSpotEdit.jsx';
import Discuss from './pages/Discuss.jsx';
import DiscussPost from './pages/DiscussPost.jsx';
import Table from './pages/Table.jsx';
import TableMod from './pages/TableMod.jsx';
import TableNew from './pages/TableNew.jsx';
import BrowseTables from './pages/BrowseTables.jsx';
import DiscussSearch from './pages/DiscussSearch.jsx';
import PostThread from './pages/PostThread.jsx';
import PostChooser from './pages/PostChooser.jsx';
import AdminReports from './pages/AdminReports.jsx';
import Discover from './pages/Discover.jsx';
import SpotDetails from './pages/SpotDetails.jsx';
import SettingsLayout from './pages/settings/SettingsLayout.jsx';
import ProfileSection from './pages/settings/ProfileSection.jsx';
import AccountSection from './pages/settings/AccountSection.jsx';
import PrivacySection from './pages/settings/PrivacySection.jsx';
import NotificationsSection from './pages/settings/NotificationsSection.jsx';
import AppearanceSection from './pages/settings/AppearanceSection.jsx';
import MapSection from './pages/settings/MapSection.jsx';
import AccessibilitySection from './pages/settings/AccessibilitySection.jsx';
import HelpSection from './pages/settings/HelpSection.jsx';
import { isOn } from './lib/features.js';
import KeyboardShortcuts from './components/KeyboardShortcuts.jsx';
import SavesHost from './components/saves/SavesHost.jsx';

// Old /discussion/:id links: the post page settles on the post's real /t/<handle>/posts/<id> URL once it loads.
function OldThreadRedirect() {
  const { id } = useParams();
  return <Navigate to={isOn('tables') ? `/t/general/posts/${id}` : `/posts/${id}`} replace />;
}

// Old /t/:handle/posts/:id[/comment/:cid] links while Tables are off: the same post at /posts/:id.
function OldTablePostRedirect() {
  const { id, cid } = useParams();
  return <Navigate to={cid ? `/posts/${id}/comment/${cid}` : `/posts/${id}`} replace />;
}
const tabled = (el) => (isOn('tables') ? el : <Navigate to="/discuss" replace />);

// An inactive section (lib/features.js): its routes stay defined, but visiting them goes to Discover.
// Editing posted spots is off in simpler mode: /spots/:id/edit goes back to the spot.
function EditOff() { const { id } = useParams(); return <Navigate to={`/spots/${id}`} replace />; }
const gated = (key, el) => (isOn(key) ? el : <Navigate to="/discover" replace />);

const signedIn = (el) => <ProtectedRoute>{el}</ProtectedRoute>;
const signedOut = (el) => <PublicOnlyRoute>{el}</PublicOnlyRoute>;

function Root() {
  return (
    <>
      <KeyboardShortcuts />
      <SavesHost />
      <Outlet />
    </>
  );
}

// A data router, so settings can warn before leaving with unsaved edits (useBlocker).
export const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<Root />}>
      <Route path="/" element={signedOut(isOn('landingMap') ? <Landing /> : <LandingSimple />)} />
      <Route path="/signin" element={signedOut(<SignIn />)} />
      <Route path="/signup" element={signedOut(<SignUp />)} />
      <Route path="/forgot-password" element={isOn('forgotPassword') ? <ForgotPassword /> : <Navigate to="/signin" replace />} />
      <Route path="/reset-password" element={isOn('forgotPassword') ? <ResetPassword /> : <Navigate to="/signin" replace />} />
      <Route path="/map" element={signedIn(<Home />)} />
      <Route path="/settings" element={gated('settings', signedIn(<SettingsLayout />))}>
        <Route path="profile" element={<ProfileSection />} />
        <Route path="account" element={<AccountSection />} />
        <Route path="privacy" element={<PrivacySection />} />
        <Route path="notifications" element={<NotificationsSection />} />
        <Route path="appearance" element={<AppearanceSection />} />
        <Route path="map" element={<MapSection />} />
        <Route path="accessibility" element={<AccessibilitySection />} />
        <Route path="help" element={<HelpSection />} />
        <Route path="preferences" element={<Navigate to="/settings/appearance" replace />} />
        <Route path="*" element={<Navigate to="/settings" replace />} />
      </Route>
      <Route path="/profile" element={gated('settings', <Navigate to="/settings/profile" replace />)} />
      <Route path="/u/:username" element={isOn('profileLinks') ? <PublicProfile /> : <Navigate to="/discuss" replace />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/guidelines" element={<GuidelinesPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/whats-new" element={<WhatsNewPage />} />
      <Route path="/shortcuts" element={<ShortcutsPage />} />
      <Route path="/search" element={gated('search', signedIn(<Search />))} />
      <Route path="/discover" element={signedIn(<Discover />)} />
      <Route path="/discuss" element={signedIn(<Discuss />)} />
      <Route path="/posts/:id" element={signedIn(<DiscussPost />)} />
      <Route path="/posts/:id/comment/:cid" element={signedIn(<DiscussPost />)} />
      <Route path="/t/:handle/posts/:id" element={isOn('tables') ? signedIn(<DiscussPost />) : <OldTablePostRedirect />} />
      <Route path="/t/:handle/posts/:id/comment/:cid" element={isOn('tables') ? signedIn(<DiscussPost />) : <OldTablePostRedirect />} />
      <Route path="/discussion" element={<Navigate to="/discuss" replace />} />
      <Route path="/t/:handle" element={tabled(signedIn(<Table />))} />
      <Route path="/t/:handle/about" element={tabled(signedIn(<Table tab="about" />))} />
      <Route path="/t/:handle/mod" element={tabled(signedIn(<TableMod />))} />
      <Route path="/discuss/tables" element={tabled(signedIn(<BrowseTables />))} />
      <Route path="/discuss/tables/new" element={tabled(signedIn(<TableNew />))} />
      <Route path="/discuss/search" element={isOn('discussSearch') ? signedIn(<DiscussSearch />) : <Navigate to="/discuss" replace />} />
      <Route path="/discussion/:id" element={<OldThreadRedirect />} />
      <Route path="/friends" element={gated('friends', signedIn(<Friends />))} />
      <Route path="/groups" element={gated('groups', signedIn(<Groups />))} />
      <Route path="/groups/new" element={gated('groups', signedIn(<GroupsNew />))} />
      <Route path="/groups/join/:code" element={gated('groups', signedIn(<GroupsJoin />))} />
      <Route path="/groups/:id" element={gated('groups', signedIn(<Groups />))} />
      <Route path="/groups/:id/info" element={gated('groups', signedIn(<Groups />))} />
      <Route path="/saved" element={gated('saved', signedIn(<Saved />))} />
      <Route path="/saved/collections/:id" element={gated('saved', signedIn(<CollectionPage />))} />
      <Route path="/feed" element={<Navigate to="/discuss" replace />} />
      <Route path="/post" element={signedIn(<PostChooser />)} />
      <Route path="/post/thread" element={signedIn(<PostThread />)} />
      <Route path="/post/spot" element={signedIn(<PostSpot />)} />
      <Route path="/admin/reports" element={signedIn(<AdminReports />)} />
      <Route path="/spots/:id" element={signedIn(<SpotDetails />)} />
      <Route path="/spots/:id/edit" element={isOn('editPosts') ? signedIn(<PostSpotEdit />) : <EditOff />} />
      {import.meta.env.DEV && <Route path="/dev/inbox" element={<DevInbox />} />}
      <Route path="*" element={<NotFound />} />
    </Route>
  )
);

// Every in-app page change cross-fades (View Transitions API) instead of swapping in one frame.
// Links, redirects, navigate() and the keyboard shortcuts all go through router.navigate, so this
// covers them all. Browsers without view transitions, and students who turn motion off, switch instantly.
const plainNavigate = router.navigate.bind(router);
const motionOff = () =>
  document.documentElement.hasAttribute('data-reduce-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
router.navigate = (to, opts) => {
  if (!isOn('pageTransitions')) return plainNavigate(to, typeof to === 'number' ? opts : { ...opts, viewTransition: false }); // simpler mode: pages switch instantly
  return plainNavigate(to, typeof to === 'number' || motionOff() ? opts : { ...opts, viewTransition: opts?.viewTransition ?? true }); // links send viewTransition: undefined
};

