import type { Project, Tag, TagKind, Ticket } from '../types';

const BASE = '/api';

async function json<T>(r: Response): Promise<T> {
  if (!r.ok) throw new Error(`${r.url}: ${r.status}`);
  return r.json();
}

function send(method: string, body: unknown): RequestInit {
  return { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

export async function fetchProjects(): Promise<Project[]> {
  return json(await fetch(`${BASE}/projects`));
}

/** Like json(), but a refusal throws the server's explanation, to show to the user. */
async function jsonOrReason<T>(r: Response): Promise<T> {
  if (r.status === 400) throw new Error((await r.json()).error);
  return json(r);
}

/** A blank prefix lets the server make one from the name. */
export async function createProject(name: string, prefix: string): Promise<Project> {
  return jsonOrReason(await fetch(`${BASE}/projects`, send('POST', { name, prefix })));
}

export async function updateProjectPrefix(id: string, prefix: string): Promise<Project> {
  return jsonOrReason(await fetch(`${BASE}/projects/${id}`, send('PUT', { prefix })));
}

// Labels and epics share one API shape.
const TAG_ROUTE: Record<TagKind, string> = { label: `${BASE}/labels`, epic: `${BASE}/epics` };

export async function fetchTags(kind: TagKind): Promise<Tag[]> {
  return json(await fetch(TAG_ROUTE[kind]));
}

export async function createTag(kind: TagKind, name: string, color: string, projectId: string): Promise<Tag> {
  return json(await fetch(TAG_ROUTE[kind], send('POST', { name, color, projectId })));
}

export async function updateTag(kind: TagKind, id: string, updates: Partial<Pick<Tag, 'name' | 'color' | 'collapsed'>>): Promise<Tag> {
  return json(await fetch(`${TAG_ROUTE[kind]}/${id}`, send('PUT', updates)));
}

export async function reorderTags(kind: TagKind, ids: string[]): Promise<Tag[]> {
  return json(await fetch(`${TAG_ROUTE[kind]}/order`, send('PUT', { ids })));
}

/** Deletes a label/epic. Its tickets move to moveTo, or are left without one. */
export async function deleteTag(kind: TagKind, id: string, moveTo?: string | null): Promise<void> {
  const query = moveTo ? `?moveTo=${encodeURIComponent(moveTo)}` : '';
  await json(await fetch(`${TAG_ROUTE[kind]}/${id}${query}`, { method: 'DELETE' }));
}

export async function fetchTickets(): Promise<Ticket[]> {
  return json(await fetch(`${BASE}/tickets`));
}

export type TicketFields = Pick<Ticket, 'title' | 'description' | 'status' | 'priority' | 'type' | 'labelIds' | 'epicId'>;

export async function createTicket(projectId: string, fields: TicketFields): Promise<Ticket> {
  return json(await fetch(`${BASE}/tickets`, send('POST', { ...fields, projectId, createdAt: new Date().toISOString() })));
}

export async function updateTicket(id: string, updates: Partial<TicketFields>): Promise<Ticket> {
  return json(await fetch(`${BASE}/tickets/${id}`, send('PUT', updates)));
}

/** Upload an image and return the URL to reference it by. */
export async function uploadImage(file: Blob): Promise<string> {
  const r = await fetch(`${BASE}/uploads`, { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
  const { url } = await json<{ url: string }>(r);
  return url;
}

export async function deleteTicket(id: string): Promise<void> {
  await json(await fetch(`${BASE}/tickets/${id}`, { method: 'DELETE' }));
}

export interface AuthState {
  canEdit: boolean;
  /** The signed-in editor's Google account, if any. */
  email: string | null;
  /** For Google's sign-in button; null when sign-in isn't set up (or auth is off for local development). */
  googleClientId: string | null;
}

export async function fetchAuth(): Promise<AuthState> {
  return json(await fetch(`${BASE}/auth/me`));
}

/** Why a sign-in didn't sign in. */
export type SignInResult = 'ok' | 'denied' | 'failed';

/** Hands the server the ID token from Google's button; it sets the session cookie if the account may edit. */
export async function signInWithGoogle(credential: string): Promise<SignInResult> {
  const r = await fetch(`${BASE}/auth/google`, send('POST', { credential }));
  if (r.ok) return 'ok';
  return r.status === 403 ? 'denied' : 'failed';
}

export async function signOut(): Promise<void> {
  await json(await fetch(`${BASE}/auth/logout`, { method: 'POST' }));
}
