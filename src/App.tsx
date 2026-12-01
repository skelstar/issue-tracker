import { useEffect, useState } from 'react';
import Board from './components/Board';
import GoogleSignInButton from './components/GoogleSignInButton';
import * as api from './api/client';

const AUTH_MESSAGES = {
  denied: 'That Google account can’t edit this board.',
  failed: 'Sign-in didn’t work. Please try again.',
  unavailable: 'Couldn’t load Google sign-in. Check your connection and reload.',
};

export default function App() {
  const [auth, setAuth] = useState<api.AuthState | null>(null);
  const [authMessage, setAuthMessage] = useState<string | null>(null);

  useEffect(() => {
    // If this fails, show the board read-only rather than not at all.
    api.fetchAuth()
      .then(setAuth)
      .catch(() => setAuth({ canEdit: false, email: null, googleClientId: null }));
  }, []);

  async function handleCredential(credential: string) {
    const result = await api.signInWithGoogle(credential).catch((): api.SignInResult => 'failed');
    // Start again editable, with the board loaded fresh.
    if (result === 'ok') window.location.reload();
    else setAuthMessage(AUTH_MESSAGES[result]);
  }

  async function handleSignOut() {
    await api.signOut();
    // Start again read-only, closing anything that was open for editing.
    window.location.reload();
  }

  return (
    <div className="app">
      <header className="app-header">
        <img src="/icon-64.png" alt="" className="app-header-icon" />
        <h1>Issue Tracker</h1>
        {auth?.googleClientId && (
          <div className="app-header-auth">
            {auth.email ? (
              <>
                <span className="app-header-email">{auth.email}</span>
                <button className="app-header-btn" onClick={handleSignOut}>Sign out</button>
              </>
            ) : (
              <GoogleSignInButton
                clientId={auth.googleClientId}
                onCredential={handleCredential}
                onLoadError={() => setAuthMessage(AUTH_MESSAGES.unavailable)}
              />
            )}
          </div>
        )}
      </header>
      {authMessage && (
        <div className="auth-notice" role="status">
          <span>{authMessage}</span>
          <button className="auth-notice-close" onClick={() => setAuthMessage(null)} aria-label="Dismiss">×</button>
        </div>
      )}
      <main className="app-main">
        {auth ? <Board canEdit={auth.canEdit} /> : <div className="loading">Loading…</div>}
      </main>
    </div>
  );
}
