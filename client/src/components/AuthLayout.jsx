import Logo from './Logo.jsx';
import Campanile from './Campanile.jsx';

/** Sign in, sign up, forgot and reset password: one centered column, nothing else on the page. */
export default function AuthLayout({ children }) {
  return (
    <div className="auth">
      <header className="auth__header">
        <Logo />
      </header>
      <main className="auth__form" id="main">{children}</main>
      <footer className="auth__footer">
        <Campanile height={28} />
        <span className="label-12 secondary">Made by Brian Huang, Kotaro Kim, Tabitha Choi, Priya Sharma</span>
      </footer>
    </div>
  );
}
