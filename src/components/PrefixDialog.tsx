import { useState, useEffect, useRef } from 'react';
import type { Project } from '../types';

interface Props {
  project: Project;
  onClose: () => void;
  /** Rejects with the reason when the prefix can't be used. */
  onSave: (prefix: string) => Promise<void>;
}

/** Change what a project's ticket keys start with. */
export default function PrefixDialog({ project, onClose, onSave }: Props) {
  const [prefix, setPrefix] = useState(project.prefix);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => { inputRef.current?.select(); }, []);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !prefix.trim()) return;
    setBusy(true);
    try {
      await onSave(prefix.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Couldn’t save the prefix');
      setBusy(false);
    }
  }

  return (
    <div className="dialog-backdrop" onClick={onClose}>
      <div className="dialog" onClick={e => e.stopPropagation()}>
        <div className="dialog-header">
          <h2>Ticket prefix</h2>
          <button className="dialog-close" onClick={onClose} aria-label="Close">×</button>
        </div>
        <form onSubmit={handleSubmit}>
          <div className="form-field">
            <label htmlFor="ticket-prefix">Prefix for {project.name}</label>
            <input
              id="ticket-prefix"
              ref={inputRef}
              type="text"
              maxLength={6}
              value={prefix}
              onChange={e => { setPrefix(e.target.value.toUpperCase()); setError(''); }}
            />
            {error && <span className="form-error" role="alert">{error}</span>}
            <span className="form-hint">
              Tickets are numbered like {prefix || project.prefix}-42. Changing this renames every ticket in the project.
            </span>
          </div>
          <div className="dialog-actions">
            <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn-primary" disabled={busy || !prefix.trim()}>Save</button>
          </div>
        </form>
      </div>
    </div>
  );
}
