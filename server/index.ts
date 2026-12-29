import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { registerAuthRoutes, requireEditorForWrites } from './auth';

const app = express();
const PORT = 3001;

const DATA_DIR = path.join(__dirname, 'data');
const TICKETS_FILE = path.join(DATA_DIR, 'tickets.json');
const LABELS_FILE = path.join(DATA_DIR, 'labels.json');
const PROJECTS_FILE = path.join(DATA_DIR, 'projects.json');
const EPICS_FILE = path.join(DATA_DIR, 'epics.json');

app.use(cors());
app.use(express.json());
// Everyone can read; only a signed-in editor can change anything (see auth.ts).
app.use('/api', requireEditorForWrites);
registerAuthRoutes(app);

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
if (!fs.existsSync(TICKETS_FILE)) fs.writeFileSync(TICKETS_FILE, '[]');
if (!fs.existsSync(LABELS_FILE)) fs.writeFileSync(LABELS_FILE, '[]');
if (!fs.existsSync(PROJECTS_FILE)) fs.writeFileSync(PROJECTS_FILE, '[]');
if (!fs.existsSync(EPICS_FILE)) fs.writeFileSync(EPICS_FILE, '[]');

function read<T>(file: string): T[] {
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

function write<T>(file: string, data: T[]): void {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

type Row = Record<string, unknown>;

// Labels used to be shared by all projects; now each label belongs to one project
// (projectId) and defines that project's swimlanes. Migrate old data once: a label used
// by several projects is kept for the first and copied for the others, with those
// projects' tickets repointed to their copy. A label no ticket uses gets projectId null
// (it was never visible anyway). Backs up both files before changing them.
function migrateLabelsToProjects(): void {
  const labels = read<Row>(LABELS_FILE);
  if (labels.every(l => 'projectId' in l)) return;
  const tickets = read<Row>(TICKETS_FILE);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(LABELS_FILE, `${LABELS_FILE}.${stamp}.bak`);
  fs.copyFileSync(TICKETS_FILE, `${TICKETS_FILE}.${stamp}.bak`);

  const migrated: Row[] = [];
  for (const label of labels) {
    if ('projectId' in label) { migrated.push(label); continue; }
    const projectIds = [...new Set(tickets.filter(t => t.labelId === label.id).map(t => t.projectId))];
    if (projectIds.length === 0) { migrated.push({ ...label, projectId: null }); continue; }
    projectIds.forEach((projectId, i) => {
      const id = i === 0 ? label.id : uuidv4();
      migrated.push({ ...label, id, projectId });
      if (i > 0) {
        for (const t of tickets) if (t.labelId === label.id && t.projectId === projectId) t.labelId = id;
      }
    });
  }
  write(LABELS_FILE, migrated);
  write(TICKETS_FILE, tickets);
  console.log(`Migrated ${labels.length} shared labels to ${migrated.length} per-project labels (backup suffix ${stamp}.bak)`);
}

// Tickets used to have one label (labelId); now they have any number (labelIds).
// Runs after migrateLabelsToProjects, which still reads labelId. Backs up tickets first.
function migrateTicketsToLabelIds(): void {
  const tickets = read<Row>(TICKETS_FILE);
  if (tickets.every(t => Array.isArray(t.labelIds) && !('labelId' in t))) return;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(TICKETS_FILE, `${TICKETS_FILE}.${stamp}.bak`);
  for (const t of tickets) {
    if (!Array.isArray(t.labelIds)) t.labelIds = t.labelId ? [t.labelId] : [];
    delete t.labelId;
  }
  write(TICKETS_FILE, tickets);
  console.log(`Migrated ${tickets.length} tickets from labelId to labelIds (backup suffix ${stamp}.bak)`);
}

migrateLabelsToProjects();
migrateTicketsToLabelIds();

// A ticket's key is its project's prefix and its number, e.g. DW-42. Numbers are given out per
// project by the server and never reused; project.lastNumber remembers the highest one. Only the
// number is stored on the ticket, so changing a project's prefix renames all its tickets' keys.
const PREFIX_PATTERN = /^[A-Z][A-Z0-9]{0,5}$/;

/** A prefix nothing else uses, from the name's initials: dot-watcher -> DW, Kraken -> KR. */
function suggestPrefix(name: string, taken: Set<unknown>): string {
  const words = name.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const initials = words.length > 1 ? words.map(w => w[0]).join('') : (words[0] ?? '').slice(0, 2);
  const base = initials.replace(/^[0-9]+/, '').slice(0, 4) || 'P';
  let prefix = base;
  for (let i = 2; taken.has(prefix); i++) prefix = base + i;
  return prefix;
}

/** Why this prefix can't be used by the project, or null when it can. */
function prefixError(prefix: string, projects: Row[], projectId?: unknown): string | null {
  if (!PREFIX_PATTERN.test(prefix)) return 'A prefix is 1 to 6 letters or digits, starting with a letter';
  const owner = projects.find(p => p.prefix === prefix && p.id !== projectId);
  return owner ? `${owner.name} already uses ${prefix}` : null;
}

/** The project's next ticket number. The caller writes the projects file. */
function takeNumber(project: Row): number {
  const number = ((project.lastNumber as number) ?? 0) + 1;
  project.lastNumber = number;
  return number;
}

// Gives projects without a prefix one, and numbers tickets without a number, oldest first.
// Backs up both files before changing them.
function migrateTicketNumbers(): void {
  const projects = read<Row>(PROJECTS_FILE);
  const tickets = read<Row>(TICKETS_FILE);
  const unprefixed = projects.filter(p => !p.prefix);
  const unnumbered = tickets
    .filter(t => !t.number && projects.some(p => p.id === t.projectId))
    .sort((a, b) => String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
  if (unprefixed.length === 0 && unnumbered.length === 0) return;

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.copyFileSync(PROJECTS_FILE, `${PROJECTS_FILE}.${stamp}.bak`);
  fs.copyFileSync(TICKETS_FILE, `${TICKETS_FILE}.${stamp}.bak`);

  for (const project of unprefixed) {
    project.prefix = suggestPrefix(String(project.name ?? ''), new Set(projects.map(p => p.prefix)));
  }
  for (const ticket of unnumbered) ticket.number = takeNumber(projects.find(p => p.id === ticket.projectId)!);
  write(PROJECTS_FILE, projects);
  write(TICKETS_FILE, tickets);
  console.log(`Numbered ${unnumbered.length} tickets; prefixed ${unprefixed.length} projects (backup suffix ${stamp}.bak)`);
}

migrateTicketNumbers();

/** How a ticket refers to labels (many) or epics (one). */
interface TicketRef {
  uses(ticket: Row, id: string): boolean;
  /** Replace id with moveTo on the ticket, or just remove it when moveTo is null. */
  replace(ticket: Row, id: string, moveTo: string | null): void;
}

const LABEL_REF: TicketRef = {
  uses: (t, id) => Array.isArray(t.labelIds) && t.labelIds.includes(id),
  replace: (t, id, moveTo) => {
    const ids = (t.labelIds as string[]).map(x => (x === id ? moveTo : x)).filter((x): x is string => !!x);
    t.labelIds = [...new Set(ids)];
  },
};

const EPIC_REF: TicketRef = {
  uses: (t, id) => t.epicId === id,
  replace: (t, _id, moveTo) => { t.epicId = moveTo; },
};

app.get('/api/projects', (_req, res) => {
  res.json(read(PROJECTS_FILE));
});

// Body: { name, prefix? }. Without a prefix one is made from the name.
app.post('/api/projects', (req, res) => {
  const projects = read<Row>(PROJECTS_FILE);
  const name = String(req.body?.name ?? '').trim();
  if (!name) { res.status(400).json({ error: 'name is required' }); return; }
  const asked = String(req.body?.prefix ?? '').trim().toUpperCase();
  const prefix = asked || suggestPrefix(name, new Set(projects.map(p => p.prefix)));
  const error = prefixError(prefix, projects);
  if (error) { res.status(400).json({ error }); return; }
  const project = { id: uuidv4(), name, prefix, lastNumber: 0 };
  projects.push(project);
  write(PROJECTS_FILE, projects);
  res.json(project);
});

// Body: { prefix }.
app.put('/api/projects/:id', (req, res) => {
  const projects = read<Row>(PROJECTS_FILE);
  const project = projects.find(p => p.id === req.params.id);
  if (!project) { res.status(404).json({ error: 'Not found' }); return; }
  const prefix = String(req.body?.prefix ?? '').trim().toUpperCase();
  const error = prefixError(prefix, projects, project.id);
  if (error) { res.status(400).json({ error }); return; }
  project.prefix = prefix;
  write(PROJECTS_FILE, projects);
  res.json(project);
});

// Labels and epics are both per-project "tags" on a ticket (ticket.labelIds / ticket.epicId),
// stored in file order (the user's chosen order). Both are optional on a ticket.
function registerTagRoutes(route: string, file: string, ref: TicketRef): void {
  app.get(route, (_req, res) => {
    res.json(read(file));
  });

  app.post(route, (req, res) => {
    const { name, color, projectId } = req.body ?? {};
    if (typeof name !== 'string' || !name.trim() || typeof projectId !== 'string') {
      res.status(400).json({ error: 'name and projectId are required' }); return;
    }
    const tags = read<Row>(file);
    const tag = { id: uuidv4(), name: name.trim(), color, projectId };
    tags.push(tag);
    write(file, tags);
    res.json(tag);
  });

  // Reorder. Body: { ids: string[] } in the desired order; any not listed keep their
  // relative order at the end.
  app.put(`${route}/order`, (req, res) => {
    const ids: unknown = req.body?.ids;
    if (!Array.isArray(ids)) { res.status(400).json({ error: 'ids must be an array' }); return; }
    const tags = read<Row>(file);
    const byId = new Map(tags.map(t => [t.id, t]));
    const ordered = ids.filter(id => byId.has(id)).map(id => byId.get(id)!);
    const rest = tags.filter(t => !ids.includes(t.id));
    const result = [...ordered, ...rest];
    write(file, result);
    res.json(result);
  });

  app.put(`${route}/:id`, (req, res) => {
    const tags = read<Row>(file);
    const idx = tags.findIndex(t => t.id === req.params.id);
    if (idx === -1) { res.status(404).json({ error: 'Not found' }); return; }
    tags[idx] = { ...tags[idx], ...req.body, id: tags[idx].id };
    write(file, tags);
    res.json(tags[idx]);
  });

  // Delete. Tickets using it move to ?moveTo=<id> (same project), or are left without one.
  app.delete(`${route}/:id`, (req, res) => {
    const tags = read<Row>(file);
    const tag = tags.find(t => t.id === req.params.id);
    if (!tag) { res.status(404).json({ error: 'Not found' }); return; }

    let moveTo: string | null = null;
    if (req.query.moveTo) {
      const target = tags.find(t => t.id === req.query.moveTo && t.id !== tag.id && t.projectId === tag.projectId);
      if (!target) { res.status(400).json({ error: 'moveTo must be another one in the same project' }); return; }
      moveTo = target.id as string;
    }

    const tickets = read<Row>(TICKETS_FILE);
    const using = tickets.filter(t => ref.uses(t, tag.id as string));
    for (const t of using) ref.replace(t, tag.id as string, moveTo);
    if (using.length > 0) write(TICKETS_FILE, tickets);
    write(file, tags.filter(t => t.id !== tag.id));
    res.json({ ok: true, moved: using.length });
  });
}

registerTagRoutes('/api/labels', LABELS_FILE, LABEL_REF);
registerTagRoutes('/api/epics', EPICS_FILE, EPIC_REF);

/** The ticket as the API returns it, with its key (DW-42) filled in. */
function withKey(ticket: Row, projects: Row[]): Row {
  const prefix = projects.find(p => p.id === ticket.projectId)?.prefix;
  return prefix && ticket.number ? { ...ticket, key: `${prefix}-${ticket.number}` } : ticket;
}

app.get('/api/tickets', (_req, res) => {
  const projects = read<Row>(PROJECTS_FILE);
  res.json(read<Row>(TICKETS_FILE).map(t => withKey(t, projects)));
});

// By id, or by key in either case: /api/tickets/DW-42
app.get('/api/tickets/:ref', (req, res) => {
  const projects = read<Row>(PROJECTS_FILE);
  const ref = req.params.ref.toUpperCase();
  const ticket = read<Row>(TICKETS_FILE)
    .map(t => withKey(t, projects))
    .find(t => t.id === req.params.ref || t.key === ref);
  if (!ticket) { res.status(404).json({ error: 'Not found' }); return; }
  res.json(ticket);
});

app.post('/api/tickets', (req, res) => {
  const tickets = read<Row>(TICKETS_FILE);
  const projects = read<Row>(PROJECTS_FILE);
  const project = projects.find(p => p.id === req.body?.projectId);
  if (!project) { res.status(400).json({ error: 'projectId must be an existing project' }); return; }
  const { key: _key, ...body } = req.body;
  const ticket = { ...body, id: uuidv4(), number: takeNumber(project) };
  // The counter first: if the second write fails, a number is skipped rather than given out twice.
  write(PROJECTS_FILE, projects);
  tickets.push(ticket);
  write(TICKETS_FILE, tickets);
  res.json(withKey(ticket, projects));
});

app.put('/api/tickets/:id', (req, res) => {
  const tickets = read<Row>(TICKETS_FILE);
  const idx = tickets.findIndex(t => t.id === req.params.id);
  if (idx === -1) { res.status(404).json({ error: 'Not found' }); return; }
  const projects = read<Row>(PROJECTS_FILE);
  const { id: _id, number: _number, key: _key, ...updates } = req.body ?? {};
  // Moving to another project gives the ticket that project's next number.
  if (updates.projectId !== undefined && updates.projectId !== tickets[idx].projectId) {
    const project = projects.find(p => p.id === updates.projectId);
    if (!project) { res.status(400).json({ error: 'projectId must be an existing project' }); return; }
    updates.number = takeNumber(project);
    write(PROJECTS_FILE, projects);
  }
  tickets[idx] = { ...tickets[idx], ...updates };
  write(TICKETS_FILE, tickets);
  res.json(withKey(tickets[idx], projects));
});

app.delete('/api/tickets/:id', (req, res) => {
  const tickets = read<Record<string, unknown>>(TICKETS_FILE);
  const filtered = tickets.filter(t => t.id !== req.params.id);
  if (filtered.length === tickets.length) { res.status(404).json({ error: 'Not found' }); return; }
  write(TICKETS_FILE, filtered);
  res.json({ ok: true });
});

// Images pasted into ticket descriptions. The client sends the raw image bytes; the
// file is saved under a random name and referenced from the description's Markdown.
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const IMAGE_TYPES: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

app.post('/api/uploads', express.raw({ type: Object.keys(IMAGE_TYPES), limit: '10mb' }), (req, res) => {
  const ext = IMAGE_TYPES[req.headers['content-type'] ?? ''];
  if (!ext || !Buffer.isBuffer(req.body) || req.body.length === 0) {
    res.status(400).json({ error: 'Send a PNG, JPEG, GIF or WebP image' }); return;
  }
  const name = uuidv4() + ext;
  fs.writeFileSync(path.join(UPLOADS_DIR, name), req.body);
  res.json({ url: `/api/uploads/${name}` });
});

app.use('/api/uploads', express.static(UPLOADS_DIR, { immutable: true, maxAge: '1y' }));

app.use((err: { type?: string }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err.type === 'entity.too.large') { res.status(413).json({ error: 'Image is larger than 10 MB' }); return; }
  next(err);
});

app.listen(PORT, () => {
  console.log(`API server running on http://localhost:${PORT}`);
});
