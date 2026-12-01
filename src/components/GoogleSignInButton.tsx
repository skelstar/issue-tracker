import { useEffect, useRef } from 'react';

// The parts of Google Identity Services (accounts.google.com/gsi/client) used here.
interface GoogleIdentity {
  initialize(config: { client_id: string; callback: (response: { credential: string }) => void }): void;
  renderButton(parent: HTMLElement, options: Record<string, string | number>): void;
}

declare global {
  interface Window {
    google?: { accounts: { id: GoogleIdentity } };
  }
}

const SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
let scriptLoading: Promise<void> | null = null;

function loadGoogleScript(): Promise<void> {
  scriptLoading ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { scriptLoading = null; reject(new Error('Could not load Google sign-in')); };
    document.head.appendChild(script);
  });
  return scriptLoading;
}

interface Props {
  clientId: string;
  /** Called with the ID token once the person has picked their Google account. */
  onCredential: (credential: string) => void;
  onLoadError: () => void;
}

/** Google's own "Sign in with Google" button. */
export default function GoogleSignInButton({ clientId, onCredential, onLoadError }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  // The latest callbacks, so the button isn't redrawn when they change.
  const callbacks = useRef({ onCredential, onLoadError });
  callbacks.current = { onCredential, onLoadError };

  useEffect(() => {
    let cancelled = false;
    loadGoogleScript()
      .then(() => {
        const id = window.google?.accounts.id;
        if (cancelled || !id || !ref.current) return;
        id.initialize({ client_id: clientId, callback: r => callbacks.current.onCredential(r.credential) });
        id.renderButton(ref.current, { theme: 'outline', size: 'medium', text: 'signin', shape: 'rectangular' });
      })
      .catch(() => { if (!cancelled) callbacks.current.onLoadError(); });
    return () => { cancelled = true; };
  }, [clientId]);

  return <div ref={ref} className="google-signin" />;
}
