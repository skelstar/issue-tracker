import { useState, useEffect, useRef } from 'react';
import type { Ticket, Tag, Status, Priority, TicketType } from '../types';
import { STATUSES, PRIORITIES } from '../types';
import PriorityIcon from './PriorityIcon';
import TicketTypeSelect from './TicketTypeSelect';
import TagPicker, { isTagChoiceValid, tagChoiceFor, type TagChoice } from './TagPicker';
import LabelPicker from './LabelPicker';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { uploadImage } from '../api/client';

/** The image files in a paste or drop, if any. */
function imageFiles(data: DataTransfer): File[] {
  return Array.from(data.files).filter(f => f.type.startsWith('image/'));
}

/** Unsaved title and description edits, kept in localStorage until the ticket is saved. */
interface LocalDraft {
  title: string;
  description: string;
}

const DRAFT_KEY_PREFIX = 'issue-tracker.draft.';
// Images still uploading when the draft was written can't be finished later.
const UPLOAD_PLACEHOLDER = /!\[Uploading image [^\]]*…\]\(\)\n?/g;

function draftKey(ticketId: string): string {
  return DRAFT_KEY_PREFIX + ticketId;
}

function loadDraft(ticketId: string): LocalDraft | null {
  try {
    const raw = localStorage.getItem(draftKey(ticketId));
    if (!raw) return null;
    const draft = JSON.parse(raw);
    return typeof draft?.title === 'string' && typeof draft?.description === 'string' ? draft : null;
  } catch {
    return null;
  }
}

function saveDraft(ticketId: string, draft: LocalDraft) {
  try { localStorage.setItem(draftKey(ticketId), JSON.stringify(draft)); } catch { /* storage unavailable: no draft */ }
}

/** Forget any unsaved edits for a ticket. */
export function clearTicketDraft(ticketId: string) {
  try { localStorage.removeItem(draftKey(ticketId)); } catch { /* storage unavailable */ }
}

export interface TicketDraft {
  title: string;
  description?: string;
  status: Status;
  priority: Priority;
  type: TicketType;
  labelIds: string[];
  epic: TagChoice;
}

interface Props {
  /** The ticket being edited. */
  ticket: Ticket;
  /** e.g. DW-42. */
  ticketKey?: string;
  labels: Tag[];
  epics: Tag[];
  onClose: () => void;
  onSave: (draft: TicketDraft) => Promise<void>;
  onCreateLabel: (name: string) => Promise<Tag>;
  onDelete: (ticket: Ticket) => void;
  /** Signed out: show the ticket without letting it be changed. */
  readOnly?: boolean;
}

/** Edit a ticket, or just show it when read-only. */
export default function TicketDialog({ ticket, ticketKey, labels, epics, onClose, onSave, onCreateLabel, onDelete, readOnly = false }: Props) {
  const savedTitle = ticket.title;
  const savedDescription = ticket.description ?? '';
  // Edits left unsaved when the dialog was last closed for this ticket.
  const [restoredDraft] = useState(() => {
    if (readOnly) return null;
    const draft = loadDraft(ticket.id);
    return draft && (draft.title !== savedTitle || draft.description !== savedDescription) ? draft : null;
  });
  const [showRestored, setShowRestored] = useState(!!restoredDraft);
  const [title, setTitle] = useState(restoredDraft?.title ?? savedTitle);
  const [description, setDescription] = useState(restoredDraft?.description ?? savedDescription);
  const [priority, setPriority] = useState<Priority>(ticket.priority ?? 3);
  const [type, setType] = useState<TicketType>(ticket.type ?? 'task');
  const [status, setStatus] = useState<Status>(ticket.status);
  const [labelIds, setLabelIds] = useState<string[]>(ticket.labelIds ?? []);
  const [epic, setEpic] = useState(tagChoiceFor(ticket.epicId));
  const [saving, setSaving] = useState(false);
  // A ticket with a description opens showing it rendered as Markdown;
  // clicking it switches to the editor.
  const [editingDescription, setEditingDescription] = useState(!readOnly && (!ticket.description?.trim() || !description.trim()));
  const [uploading, setUploading] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  // Image from the description shown enlarged over the dialog.
  const [zoomedImage, setZoomedImage] = useState<{ src: string; alt: string } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  /**
   * Insert pasted or dropped images into the description at the cursor. A placeholder
   * is inserted straight away and replaced with the image's Markdown once uploaded.
   */
  function insertImages(files: File[]) {
    const el = descriptionRef.current;
    const start = el?.selectionStart ?? description.length;
    const end = el?.selectionEnd ?? description.length;
    const placeholders = files.map(() => `![Uploading image ${Math.random().toString(36).slice(2, 8)}…]()`);
    const inserted = placeholders.join('\n');
    setDescription(d => d.slice(0, start) + inserted + d.slice(end));
    setUploadError(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + inserted.length, start + inserted.length);
    });
    files.forEach(async (file, i) => {
      setUploading(n => n + 1);
      try {
        const url = await uploadImage(file);
        setDescription(d => d.replace(placeholders[i], `![image](${url})`));
      } catch (err) {
        console.error('Image upload failed:', err);
        setUploadError('Couldn’t upload image (PNG, JPEG, GIF or WebP up to 10 MB).');
        setDescription(d => d.replace(placeholders[i], ''));
      } finally {
        setUploading(n => n - 1);
      }
    });
  }

  // Save title and description edits as they're made, so closing the dialog
  // without saving doesn't lose them.
  useEffect(() => {
    if (readOnly) return;
    const draft = { title, description: description.replace(UPLOAD_PLACEHOLDER, '') };
    if (draft.title === savedTitle && draft.description === savedDescription) clearTicketDraft(ticket.id);
    else saveDraft(ticket.id, draft);
  }, [title, description, savedTitle, savedDescription, ticket.id, readOnly]);

  function discardDraft() {
    clearTicketDraft(ticket.id);
    setTitle(savedTitle);
    setDescription(savedDescription);
    setEditingDescription(!savedDescription.trim());
    setShowRestored(false);
  }

  function handleCancel() {
    clearTicketDraft(ticket.id);
    onClose();
  }

  useEffect(() => {
    if (readOnly) return;
    titleRef.current?.focus();
    titleRef.current?.select();
  }, [readOnly]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      // Escape closes an enlarged image first, then the dialog.
      if (zoomedImage) setZoomedImage(null);
      else onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, zoomedImage]);

  const canSave = !readOnly && !saving && uploading === 0 && !!title.trim() && isTagChoiceValid(epic, epics);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSave) return;
    setSaving(true);
    try {
      await onSave({ title: title.trim(), description: description.trim() || undefined, status, priority, type, labelIds, epic });
      clearTicketDraft(ticket.id);
    } catch (err) {
      console.error('Failed to save ticket:', err);
      setSaving(false);
    }
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" onClick={e => e.stopPropagation()}>
        <div className="dialog-header">
          <h2>
            {readOnly ? 'Ticket' : 'Edit Ticket'}
            {ticketKey && <span className="dialog-ticket-key">{ticketKey}</span>}
          </h2>
          <button className="dialog-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <form onSubmit={handleSubmit}>
          {showRestored && (
            <div className="draft-notice">
              <span>Restored your unsaved changes.</span>
              <button type="button" className="draft-notice-discard" onClick={discardDraft}>Discard</button>
            </div>
          )}
          {/* Disables every field when read-only; links and images in the description still work. */}
          <fieldset className="dialog-fieldset" disabled={readOnly}>
          <div className="form-field">
            <label htmlFor="ticket-title">Title</label>
            <input
              id="ticket-title"
              ref={titleRef}
              type="text"
              value={title}
              onChange={e => setTitle(e.target.value)}
              placeholder="What needs to be done?"
            />
          </div>
          <div className="form-row">
          <div className="form-field form-field--inline">
            <label>Priority</label>
            <div className="priority-picker">
              {PRIORITIES.map(p => (
                <button
                  key={p.value}
                  type="button"
                  className={`priority-pick-btn${priority === p.value ? ' active' : ''}`}
                  onClick={() => setPriority(p.value)}
                  title={p.label}
                >
                  <PriorityIcon priority={p.value} size="md" />
                </button>
              ))}
            </div>
          </div>
          <div className="form-field form-field--inline">
            <label>Type</label>
            <TicketTypeSelect value={type} onChange={setType} />
          </div>
          </div>
          <div className="form-field">
            <label htmlFor="ticket-description">Description {!readOnly && <span className="form-label-optional">(optional)</span>}</label>
            {editingDescription ? (
              <textarea
                id="ticket-description"
                ref={descriptionRef}
                value={description}
                onChange={e => setDescription(e.target.value)}
                onPaste={e => {
                  const files = imageFiles(e.clipboardData);
                  if (!files.length) return;
                  e.preventDefault();
                  insertImages(files);
                }}
                onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
                onDrop={e => {
                  const files = imageFiles(e.dataTransfer);
                  if (!files.length) return;
                  e.preventDefault();
                  insertImages(files);
                }}
                onBlur={() => { if (description.trim() && uploading === 0) setEditingDescription(false); }}
                onKeyDown={e => {
                  if (e.key === 'Escape' && description.trim()) {
                    e.stopPropagation();
                    setEditingDescription(false);
                  }
                }}
                autoFocus={!!ticket.description?.trim()}
                placeholder="Add more detail… (Markdown supported; paste or drop images)"
                rows={6}
              />
            ) : (
              <div
                className="markdown-preview"
                role={readOnly ? undefined : 'button'}
                tabIndex={readOnly ? undefined : 0}
                title={readOnly ? undefined : 'Click to edit'}
                onClick={e => {
                  // Let links inside the description open normally.
                  const target = e.target as HTMLElement;
                  if (target.closest('a')) return;
                  if (target instanceof HTMLImageElement) {
                    setZoomedImage({ src: target.src, alt: target.alt });
                    return;
                  }
                  if (!readOnly) setEditingDescription(true);
                }}
                onKeyDown={e => {
                  if (!readOnly && e.key === 'Enter' && e.target === e.currentTarget) {
                    e.preventDefault();
                    setEditingDescription(true);
                  }
                }}
              >
                <Markdown
                  remarkPlugins={[remarkGfm]}
                  components={{ a: props => <a {...props} target="_blank" rel="noreferrer" /> }}
                >
                  {description || '_No description_'}
                </Markdown>
              </div>
            )}
            {uploading > 0 && <div className="form-hint">Uploading image…</div>}
            {uploadError && <div className="form-hint form-hint--error">{uploadError}</div>}
          </div>
          <TagPicker kind="epic" id="ticket-epic" tags={epics} choice={epic} onChange={setEpic} />
          <LabelPicker labels={labels} selected={labelIds} onChange={setLabelIds} onCreate={onCreateLabel} />
          <div className="form-field">
            <label htmlFor="ticket-status">Status</label>
            <select id="ticket-status" value={status} onChange={e => setStatus(e.target.value as Status)}>
              {STATUSES.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </div>
          </fieldset>
          <div className="dialog-actions">
            {readOnly ? (
              <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
            ) : (
              <>
                <button type="button" className="btn-danger dialog-actions-left" onClick={() => onDelete(ticket)}>
                  Delete
                </button>
                <button type="button" className="btn-secondary" onClick={handleCancel}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={!canSave}>
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </>
            )}
          </div>
        </form>
      </div>
      {zoomedImage && (
        <div
          className="image-zoom"
          role="dialog"
          aria-label="Enlarged image"
          onClick={e => { e.stopPropagation(); setZoomedImage(null); }}
        >
          <img src={zoomedImage.src} alt={zoomedImage.alt} />
          <button className="image-zoom-close" aria-label="Close image">×</button>
        </div>
      )}
    </div>
  );
}
