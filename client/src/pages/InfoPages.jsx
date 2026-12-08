import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import AppShell from '../components/AppShell.jsx';
import Logo from '../components/Logo.jsx';
import { isOn } from '../lib/features.js';
import { APP_VERSION } from './settings/HelpSection.jsx';

/** Plain reading pages: signed in they sit in the app shell, signed out under a simple header. */
// Settings is inactive (lib/features.js): name the page without linking to it.
const SettingsLink = ({ to, children }) => (isOn('settings') ? <Link to={to}>{children}</Link> : <>{children}</>);

function InfoPage({ title, updated, children }) {
  const { user } = useAuth();
  useEffect(() => { document.title = `${title} · CalSpots`; }, [title]);
  const body = (
    <article className="container container--narrow prose">
      <h1 className="display-28">{title}</h1>
      {updated && <p className="label-12 secondary">Last updated {updated}</p>}
      {children}
    </article>
  );
  if (user) return <AppShell>{body}</AppShell>;
  return (
    <div className="public-shell">
      <header className="landing__header container"><Logo /><Link to="/signin" className="btn btn--secondary">Sign in</Link></header>
      <main id="main">{body}</main>
    </div>
  );
}

export function HelpPage() {
  const qa = [
    ['What is CalSpots?', 'A map of places to study around UC Berkeley: libraries, cafés, lounges, outdoor spots and more, with notes and ratings from students.'],
    ['Who can sign up?', 'Anyone with a @berkeley.edu email address.'],
    isOn('saved') && ['How do I save a spot?', 'Open the map, tap a pin and choose Save. Saved spots appear on your profile under Saved Spots (only you see them unless you choose to show them in Privacy and Location).'],
    ['How do I change what others see on my profile?', 'Settings › Privacy and Location. The preview at the top of Settings › Profile shows exactly what others see.'],
    ['I forgot my password.', 'Use “Forgot password?” on the sign-in page. We email a link to your Berkeley address, or to your backup email if you added one in Settings › Account.'],
    ['How does two-step verification work?', 'After your password, we email a 6-digit code to your Berkeley address. Turn it on in Settings › Account.'],
    ['Someone is bothering me.', 'Open their profile and choose Block, or add their username in Settings › Privacy and Location › Blocked users. Use Report if they break the community guidelines.'],
    ['How do I delete my account?', 'Settings › Account › Delete account. You choose whether your spots and reviews stay as “Deleted user” or are removed.'],
    ['Are the spot hours right?', 'Hours come from OpenStreetMap where it lists them. They can be out of date, so check the place’s own website before a long walk.'],
  ];
  return (
    <InfoPage title="Help center">
      <p>Can’t find your answer? Use Send feedback or Contact the team in <SettingsLink to="/settings/help">Settings › Help and About</SettingsLink>.</p>
      <dl className="faq">
        {qa.filter(Boolean).map(([q, a]) => (
          <div key={q}><dt>{q}</dt><dd>{a}</dd></div>
        ))}
      </dl>
    </InfoPage>
  );
}

export function GuidelinesPage() {
  return (
    <InfoPage title="Community guidelines" updated="December 6, 2026">
      <p>CalSpots works because students share honest, useful information about places to study. Keep it that way.</p>
      <h2 className="display-20">Do</h2>
      <ul>
        <li>Review places you’ve actually studied in, and say what it was like: noise, outlets, Wi-Fi, how crowded.</li>
        <li>Post real spots that are open to students, with an accurate location.</li>
        <li>Be kind about crowded places. Everyone’s studying for something.</li>
      </ul>
      <h2 className="display-20">Don’t</h2>
      <ul>
        <li>Harass, threaten or share private information about anyone.</li>
        <li>Post spam, ads, or fake reviews of a place you own or work at.</li>
        <li>Post spots that are private property, restricted rooms or unsafe.</li>
        <li>Share someone’s location or study habits without their permission.</li>
      </ul>
      <h2 className="display-20" id="reporting">Reporting</h2>
      <p>To report a person, open their profile and choose Report. To report a spot or anything else, use Report a problem in <SettingsLink to="/settings/help">Settings › Help and About</SettingsLink> and name the spot. Reports go to the CalSpots team; the person isn’t told who reported them.</p>
    </InfoPage>
  );
}

export function TermsPage() {
  return (
    <InfoPage title="Terms of service" updated="December 6, 2026">
      <p>These terms are a plain-language draft for a student project and will be reviewed before CalSpots grows. By using CalSpots you agree to them.</p>
      <h2 className="display-20">Your account</h2>
      <p>You need a @berkeley.edu email and must be 13 or older. Keep your password private; you’re responsible for what happens on your account.</p>
      <h2 className="display-20">What you post</h2>
      <p>You own your reviews and spots. By posting, you let CalSpots show them to other users. Follow the <Link to="/guidelines">community guidelines</Link>; we may remove content or accounts that don’t.</p>
      <h2 className="display-20">No guarantees</h2>
      <p>Spot information comes from students and OpenStreetMap and may be wrong or out of date. CalSpots is provided as is.</p>
      <h2 className="display-20">Not affiliated</h2>
      <p>CalSpots is made by Berkeley students and is not affiliated with or endorsed by the University of California.</p>
    </InfoPage>
  );
}

export function PrivacyPage() {
  return (
    <InfoPage title="Privacy policy" updated="December 6, 2026">
      <p>A plain-language summary of what CalSpots stores and why.</p>
      <h2 className="display-20">What we store</h2>
      <ul>
        <li>Your account: name, username, Berkeley email, optional backup email, birthday, and the profile details you add.</li>
        <li>What you post and save: spots, reviews, saved spots, search history and recently viewed spots.</li>
        <li>Security records: signed-in devices (device type, browser, approximate city from your network) and your last sign-ins.</li>
        <li>Your settings, including privacy and notification choices.</li>
      </ul>
      <h2 className="display-20">What we don’t do</h2>
      <ul>
        <li>We don’t sell your data or show ads.</li>
        <li>Your location is used only in your browser to sort and center the map. It’s never stored on our servers or shown to anyone.</li>
        <li>Only you can see your birthday.</li>
      </ul>
      <h2 className="display-20">Your controls</h2>
      <p>Choose what others see in <SettingsLink to="/settings/privacy">Settings › Privacy and Location</SettingsLink>. Download everything we have about you, clear your history, or delete your account at any time.</p>
      <h2 className="display-20">Services we use</h2>
      <p>MongoDB Atlas stores the data, Vercel runs the site, Gmail sends account emails, and map images come from OpenStreetMap.</p>
    </InfoPage>
  );
}

export function WhatsNewPage() {
  const releases = [
    ['0.4.0', 'December 2026', ['A full Settings page: profile, account security, privacy, notifications, appearance, map preferences and accessibility.', 'Profile photos and banners, public profiles, and blocking.', 'Two-step verification, signed-in devices and login history.', 'Download your data or delete your account.']],
    ['0.3.0', 'December 2026', ['53 real study spots in seven categories, with icons and a legend on the map.', 'Trackpad pinch to zoom on the landing map.']],
    ['0.2.0', 'December 2026', ['Sign up with your Berkeley email, sign in with email or username, and reset your password by email.']],
  ];
  return (
    <InfoPage title="What’s new">
      <p className="label-13 secondary">You’re on version {APP_VERSION}.</p>
      {releases.map(([v, when, items]) => (
        <section key={v} className="release">
          <h2 className="display-20">{v} <span className="label-13 secondary">{when}</span></h2>
          <ul>{items.map((i) => <li key={i}>{i}</li>)}</ul>
        </section>
      ))}
    </InfoPage>
  );
}

export const SHORTCUTS = [
  ['?', 'Show keyboard shortcuts'],
  ['/', 'Search spots (on the map)'],
  isOn('panelHide') && ['[', 'Show or hide the list (on the map)'],
  ['g then d', 'Go to Discover'],
  ['g then m', 'Go to the map'],
  isOn('settings') && ['g then s', 'Go to settings'],
  ['g then p', 'Go to your profile'],
  ['Esc', 'Close a dialog'],
].filter(Boolean);

export function ShortcutsPage() {
  const { user } = useAuth();
  return (
    <InfoPage title="Keyboard shortcuts">
      {user && !user.settings.accessibility.shortcuts && <p className="form-alert">Shortcuts are turned off. Turn them on in <SettingsLink to="/settings/accessibility">Settings › Accessibility</SettingsLink>.</p>}
      <dl className="shortcut-list">
        {SHORTCUTS.map(([k, label]) => (
          <div key={k}><dt>{k.split(' then ').map((p, i) => <span key={p}>{i > 0 && ' then '}<kbd>{p}</kbd></span>)}</dt><dd>{label}</dd></div>
        ))}
      </dl>
    </InfoPage>
  );
}
