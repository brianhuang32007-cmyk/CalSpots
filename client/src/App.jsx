import { Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute, PublicOnlyRoute } from './auth/AuthContext.jsx';
import Landing from './pages/Landing.jsx';
import SignIn from './pages/SignIn.jsx';
import SignUp from './pages/SignUp.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Home from './pages/Home.jsx';
import { ComingNext, DevInbox, NotFound } from './pages/Account.jsx';
import SettingsLayout from './pages/settings/SettingsLayout.jsx';
import ProfileSettings from './pages/settings/ProfileSettings.jsx';
import PrivacySettings from './pages/settings/PrivacySettings.jsx';
import PreferencesSettings from './pages/settings/PreferencesSettings.jsx';

const signedIn = (el) => <ProtectedRoute>{el}</ProtectedRoute>;
const signedOut = (el) => <PublicOnlyRoute>{el}</PublicOnlyRoute>;

export default function App() {
  return (
    <Routes>
      <Route path="/" element={signedOut(<Landing />)} />
      <Route path="/signin" element={signedOut(<SignIn />)} />
      <Route path="/signup" element={signedOut(<SignUp />)} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/map" element={signedIn(<Home />)} />
      <Route path="/settings" element={signedIn(<SettingsLayout />)}>
        <Route index element={<Navigate to="profile" replace />} />
        <Route path="profile" element={<ProfileSettings />} />
        <Route path="privacy" element={<PrivacySettings />} />
        <Route path="preferences" element={<PreferencesSettings />} />
        <Route path="*" element={<Navigate to="profile" replace />} />
      </Route>
      <Route path="/profile" element={<Navigate to="/settings/profile" replace />} />
      <Route path="/search" element={signedIn(<ComingNext title="Search">Search across every spot by name, category and feature. For now, the search box on the map covers this.</ComingNext>)} />
      <Route path="/feed" element={signedIn(<ComingNext title="Feed">A place to ask where to study and share the spots you find.</ComingNext>)} />
      <Route path="/post" element={signedIn(<ComingNext title="Post a spot">Add a study spot with its location, category and features.</ComingNext>)} />
      <Route path="/spots/:id" element={signedIn(<ComingNext title="Spot details">Each spot will get its own page with photos, notes and hours.</ComingNext>)} />
      {import.meta.env.DEV && <Route path="/dev/inbox" element={<DevInbox />} />}
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}
