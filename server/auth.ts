// Sign in with Google. Anyone can read the board; only the Google accounts listed in
// EDITOR_EMAILS can change it.
//
// The page shows Google's "Sign in with Google" button. Google hands the browser an ID token
// signed with Google's keys, the page posts it here, and the server checks the signature
// against Google's public keys. No client secret is involved, so nothing here is secret:
//   GOOGLE_CLIENT_ID      OAuth "Web application" client ID from Google Cloud (public)
//   EDITOR_EMAILS         comma-separated Google accounts allowed to edit
//   APP_URL               public address, e.g. https://issue-tracker.skelstar.io (https => Secure cookie)
//   SESSION_SECRET        optional; otherwise a random one is made once and kept in server/data
//   AUTH_DISABLED=true    local development only: everyone can edit
//
// Without GOOGLE_CLIENT_ID and EDITOR_EMAILS nobody can sign in, so the board is read-only.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type express from 'express';
import { OAuth2Client } from 'google-auth-library';

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID ?? '';
const EDITOR_EMAILS = (process.env.EDITOR_EMAILS ?? '')
  .split(',')
  .map(e => e.trim().toLowerCase())
  .filter(Boolean);
const SECURE = (process.env.APP_URL ?? '').startsWith('https://');
const AUTH_DISABLED = process.env.AUTH_DISABLED === 'true';
const CONFIGURED = !!(CLIENT_ID && EDITOR_EMAILS.length);

const SESSION_COOKIE = 'it_session';
const SESSION_DAYS = 30;
const SECRET_FILE = path.join(__dirname, 'data', 'session-secret');

const google = new OAuth2Client(CLIENT_ID);

if (AUTH_DISABLED) console.warn('AUTH_DISABLED=true: anyone can edit the board');
else if (!CONFIGURED) console.warn('Google sign-in is not configured (GOOGLE_CLIENT_ID, EDITOR_EMAILS): the board is read-only');

let sessionSecret: string | null = null;

/** Signs session cookies. Made once and kept on the data volume, so sessions survive restarts. */
function getSessionSecret(): string {
  if (sessionSecret) return sessionSecret;
  if (process.env.SESSION_SECRET) return (sessionSecret = process.env.SESSION_SECRET);
  if (fs.existsSync(SECRET_FILE)) return (sessionSecret = fs.readFileSync(SECRET_FILE, 'utf-8').trim());
  sessionSecret = crypto.randomBytes(32).toString('base64url');
  fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
  fs.writeFileSync(SECRET_FILE, sessionSecret, { mode: 0o600 });
  return sessionSecret;
}

function cookies(req: express.Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSessionCookie(res: express.Response, value: string, maxAgeSeconds: number) {
  const attrs = [`${SESSION_COOKIE}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (SECURE) attrs.push('Secure');
  res.append('Set-Cookie', attrs.join('; '));
}

function sign(payload: string): string {
  return crypto.createHmac('sha256', getSessionSecret()).update(payload).digest('base64url');
}

function sameString(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

function isEditor(email: string): boolean {
  return EDITOR_EMAILS.includes(email.toLowerCase());
}

/** The signed-in editor's email, or null. Checks EDITOR_EMAILS every time, so removing someone signs them out. */
function sessionEmail(req: express.Request): string | null {
  if (!CONFIGURED) return null;
  const raw = cookies(req)[SESSION_COOKIE];
  if (!raw) return null;
  const dot = raw.lastIndexOf('.');
  if (dot < 0) return null;
  const payload = raw.slice(0, dot);
  if (!sameString(raw.slice(dot + 1), sign(payload))) return null;
  try {
    const { email, exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf-8'));
    if (typeof email !== 'string' || typeof exp !== 'number' || exp < Date.now()) return null;
    return isEditor(email) ? email : null;
  } catch {
    return null;
  }
}

function canEdit(req: express.Request): boolean {
  return AUTH_DISABLED || sessionEmail(req) !== null;
}

/** Turns away every request that would change data unless an editor is signed in. Register before the API routes. */
export function requireEditorForWrites(req: express.Request, res: express.Response, next: express.NextFunction) {
  const reading = req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS';
  if (reading || req.path.startsWith('/auth/') || canEdit(req)) { next(); return; }
  res.status(401).json({ error: 'Sign in to edit the board' });
}

export function registerAuthRoutes(app: express.Express) {
  app.get('/api/auth/me', (req, res) => {
    const signInAvailable = CONFIGURED && !AUTH_DISABLED;
    res.json({
      canEdit: canEdit(req),
      email: sessionEmail(req),
      // The page needs the client ID to show Google's button; it isn't a secret.
      googleClientId: signInAvailable ? CLIENT_ID : null,
    });
  });

  // Body: { credential } — the ID token Google's button handed the page.
  app.post('/api/auth/google', async (req, res) => {
    const credential = req.body?.credential;
    if (!CONFIGURED || typeof credential !== 'string') { res.status(400).json({ error: 'failed' }); return; }
    let email = '';
    try {
      // Checks Google's signature, the expiry, the issuer and that it was issued to this client.
      const ticket = await google.verifyIdToken({ idToken: credential, audience: CLIENT_ID });
      const claims = ticket.getPayload();
      if (claims?.email && claims.email_verified) email = claims.email;
    } catch (err) {
      console.warn('Google ID token rejected:', err instanceof Error ? err.message : err);
      res.status(401).json({ error: 'failed' }); return;
    }
    if (!email || !isEditor(email)) {
      console.warn(`Sign-in refused for ${email || 'an account with no verified email'}`);
      res.status(403).json({ error: 'denied' }); return;
    }
    const payload = Buffer.from(JSON.stringify({ email, exp: Date.now() + SESSION_DAYS * 86400_000 })).toString('base64url');
    setSessionCookie(res, `${payload}.${sign(payload)}`, SESSION_DAYS * 86400);
    res.json({ ok: true });
  });

  app.post('/api/auth/logout', (_req, res) => {
    setSessionCookie(res, '', 0);
    res.json({ ok: true });
  });
}
