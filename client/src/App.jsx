import { Navigate, Outlet, Route, createBrowserRouter, createRoutesFromElements } from 'react-router-dom';
import { ProtectedRoute, PublicOnlyRoute } from './auth/AuthContext.jsx';
import Landing from './pages/Landing.jsx';
import SignIn from './pages/SignIn.jsx';
import SignUp from './pages/SignUp.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Home from './pages/Home.jsx';
import PublicProfile from './pages/PublicProfile.jsx';
import { GuidelinesPage, HelpPage, PrivacyPage, ShortcutsPage, TermsPage, WhatsNewPage } from './pages/InfoPages.jsx';
import { ComingNext, DevInbox, NotFound } from './pages/Account.jsx';
import Saved from './pages/Saved.jsx';
import PostSpot from './pages/PostSpot.jsx';
import SettingsLayout from './pages/settings/SettingsLayout.jsx';
import ProfileSection from './pages/settings/ProfileSection.jsx';
import AccountSection from './pages/settings/AccountSection.jsx';
import PrivacySection from './pages/settings/PrivacySection.jsx';
import NotificationsSection from './pages/settings/NotificationsSection.jsx';
import AppearanceSection from './pages/settings/AppearanceSection.jsx';
import MapSection from './pages/settings/MapSection.jsx';
import AccessibilitySection from './pages/settings/AccessibilitySection.jsx';
import HelpSection from './pages/settings/HelpSection.jsx';
import KeyboardShortcuts from './components/KeyboardShortcuts.jsx';

const signedIn = (el) => <ProtectedRoute>{el}</ProtectedRoute>;
const signedOut = (el) => <PublicOnlyRoute>{el}</PublicOnlyRoute>;

function Root() {
  return (
    <>
      <KeyboardShortcuts />
      <Outlet />
    </>
  );
}

// A data router, so settings can warn before leaving with unsaved edits (useBlocker).
export const router = createBrowserRouter(
  createRoutesFromElements(
    <Route element={<Root />}>
      <Route path="/" element={signedOut(<Landing />)} />
      <Route path="/signin" element={signedOut(<SignIn />)} />
      <Route path="/signup" element={signedOut(<SignUp />)} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/map" element={signedIn(<Home />)} />
      <Route path="/settings" element={signedIn(<SettingsLayout />)}>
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
      <Route path="/profile" element={<Navigate to="/settings/profile" replace />} />
      <Route path="/u/:username" element={<PublicProfile />} />
      <Route path="/help" element={<HelpPage />} />
      <Route path="/guidelines" element={<GuidelinesPage />} />
      <Route path="/terms" element={<TermsPage />} />
      <Route path="/privacy" element={<PrivacyPage />} />
      <Route path="/whats-new" element={<WhatsNewPage />} />
      <Route path="/shortcuts" element={<ShortcutsPage />} />
      <Route path="/search" element={signedIn(<ComingNext title="Search">Search across every spot by name, category and feature. For now, the search box on the map covers this.</ComingNext>)} />
      <Route path="/discover" element={signedIn(<ComingNext title="Discover">New and popular study spots around campus, picked for you.</ComingNext>)} />
      <Route path="/discussion" element={signedIn(<ComingNext title="Discussion">Ask where to study, trade tips on quiet spots, and answer other students’ questions.</ComingNext>)} />
      <Route path="/friends" element={signedIn(<ComingNext title="Friends">Add friends, see where they like to study, and message them.</ComingNext>)} />
      <Route path="/groups" element={signedIn(<ComingNext title="Groups">Study groups for your classes and clubs, with a shared list of spots.</ComingNext>)} />
      <Route path="/saved" element={signedIn(<Saved />)} />
      <Route path="/feed" element={<Navigate to="/discussion" replace />} />
      <Route path="/post" element={signedIn(<PostSpot />)} />
      <Route path="/spots/:id" element={signedIn(<ComingNext title="Spot details">Each spot will get its own page with photos, notes and hours.</ComingNext>)} />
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
router.navigate = (to, opts) =>
  plainNavigate(to, typeof to === 'number' || motionOff() ? opts : { ...opts, viewTransition: opts?.viewTransition ?? true }); // links send viewTransition: undefined

