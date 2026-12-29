import { useState, useEffect, useRef } from 'react';
import {
  DndContext,
  DragOverlay,
  type DragStartEvent,
  type DragEndEvent,
  PointerSensor,
  useSensor,
  useSensors,
  rectIntersection,
  pointerWithin,
  type CollisionDetection,
} from '@dnd-kit/core';
import type { Ticket, Tag, TagKind, Project, Status } from '../types';
import { STATUSES, nextTagColor, retagTicket, ticketKey, ticketUsesTag } from '../types';
import * as api from '../api/client';
import { searchTerms, ticketMatches } from '../search';
import Swimlane, { SwimlaneHeader, LANE_DRAG_PREFIX, LANE_DROP_PREFIX, type Section, type CellDropData } from './Swimlane';
import TicketCard from './TicketCard';
import TicketDialog, { clearTicketDraft, type TicketDraft } from './TicketDialog';
import TagDialog from './TagDialog';
import ManageLabelsDialog from './ManageLabelsDialog';
import DeleteConfirmDialog from './DeleteConfirmDialog';
import PrefixDialog from './PrefixDialog';
import { NEW_TAG, type TagChoice } from './TagPicker';

// Lane drags may only land on lanes, ticket drags only on cells.
const collisionDetection: CollisionDetection = args => {
  const draggingLane = args.active.data.current?.type === 'lane';
  const droppableContainers = args.droppableContainers.filter(
    c => (c.data.current?.type === 'lane') === draggingLane
  );
  return draggingLane
    ? pointerWithin({ ...args, droppableContainers })
    : rectIntersection({ ...args, droppableContainers });
};

type GroupBy = 'epic' | 'none';
const GROUP_BY_KEY = 'issue-tracker.groupBy';

function loadGroupBy(): GroupBy {
  try {
    return localStorage.getItem(GROUP_BY_KEY) === 'none' ? 'none' : 'epic';
  } catch {
    return 'epic';
  }
}

const NO_EPIC_ID = '__no-epic__';
// Signed out: nothing can be dragged.
const NO_SENSORS: ReturnType<typeof useSensors> = [];

interface Props {
  /** Signed out, the board is read-only: no adding, editing, dragging or deleting. */
  canEdit: boolean;
}

export default function Board({ canEdit }: Props) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [labels, setLabels] = useState<Tag[]>([]);
  const [epics, setEpics] = useState<Tag[]>([]);
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [activeTicket, setActiveTicket] = useState<Ticket | null>(null);
  const [activeLane, setActiveLane] = useState<Section | null>(null);
  // The ticket being edited.
  const [ticketDialog, setTicketDialog] = useState<Ticket | null>(null);
  const [ticketToDelete, setTicketToDelete] = useState<Ticket | null>(null);
  // tag undefined = creating a new label/epic.
  const [tagDialog, setTagDialog] = useState<{ kind: TagKind; tag?: Tag } | null>(null);
  const [labelsOpen, setLabelsOpen] = useState(false);
  const [groupBy, setGroupBy] = useState<GroupBy>(loadGroupBy);
  const [noEpicCollapsed, setNoEpicCollapsed] = useState(false);
  // Label ids to filter on; a ticket shows if it has any of them. Empty = no filter.
  const [labelFilter, setLabelFilter] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [addingProject, setAddingProject] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newProjectPrefix, setNewProjectPrefix] = useState('');
  const [newProjectError, setNewProjectError] = useState('');
  const [prefixOpen, setPrefixOpen] = useState(false);
  const newProjectInputRef = useRef<HTMLInputElement>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } })
  );

  useEffect(() => {
    Promise.all([api.fetchProjects(), api.fetchTags('label'), api.fetchTags('epic'), api.fetchTickets()]).then(([p, l, e, t]) => {
      setProjects(p);
      setActiveProjectId(p[0]?.id ?? null);
      setLabels(l);
      setEpics(e);
      setTickets(t);
      setLoading(false);
    });
  }, []);

  useEffect(() => {
    if (addingProject) newProjectInputRef.current?.focus();
  }, [addingProject]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') closeNewProject();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  function closeNewProject() {
    setAddingProject(false);
    setNewProjectName('');
    setNewProjectPrefix('');
    setNewProjectError('');
  }

  function toggleLabelFilter(id: string) {
    setLabelFilter(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  }

  function changeGroupBy(value: GroupBy) {
    setGroupBy(value);
    try { localStorage.setItem(GROUP_BY_KEY, value); } catch { /* storage unavailable: just don't remember */ }
  }

  const terms = searchTerms(search);
  // A search covers every project; otherwise the board shows the active one.
  const searching = terms.length > 0;
  const projectLabels = labels.filter(l => l.projectId === activeProjectId);
  const filterLabels = searching ? labels.filter(l => projects.some(p => p.id === l.projectId)) : projectLabels;
  // Ignore filter ids for labels that were deleted or aren't on offer.
  const activeFilter = labelFilter.filter(id => filterLabels.some(l => l.id === id));
  const projectName = (id: string | null) => projects.find(p => p.id === id)?.name;
  // The tickets on show: those that pass both the label filter and the search.
  const shownTickets = tickets.filter(t =>
    (searching || t.projectId === activeProjectId) &&
    (activeFilter.length === 0 || activeFilter.some(id => t.labelIds?.includes(id))) &&
    ticketMatches(t, terms, ticketKey(t, projects))
  );
  const projectEpics = epics.filter(e => e.projectId === activeProjectId);
  // A ticket's labels, in the project's label order (ignoring any that no longer exist).
  const labelsOf = (ticket: Ticket) => labels.filter(l => ticket.labelIds?.includes(l.id));
  const epicsById = new Map(epics.map(e => [e.id, e]));

  const tagsOf = (kind: TagKind) => (kind === 'label' ? projectLabels : projectEpics);
  const setTagsOf = (kind: TagKind) => (kind === 'label' ? setLabels : setEpics);

  // Search results mix projects, so they're never split into epics.
  const ungrouped = searching || groupBy === 'none';

  // Sections: one per epic (in the user's order) plus "No epic" when it has tickets,
  // or a single headerless section when ungrouped. A project with no epics still gets
  // the "No epic" lane, so there are always cells whose "+" adds a ticket.
  const ticketsWithoutEpic = shownTickets.filter(t => !t.epicId || !projectEpics.some(e => e.id === t.epicId));
  const sections: { section: Section; tickets: Ticket[] }[] = ungrouped
    ? [{
        section: { id: 'all', name: 'All tickets', color: 'transparent', collapsed: false, epicId: undefined, isEpic: false },
        tickets: shownTickets,
      }]
    : [
        ...projectEpics.map(e => ({
          section: { id: e.id, name: e.name, color: e.color, collapsed: !!e.collapsed, epicId: e.id, isEpic: true },
          tickets: shownTickets.filter(t => t.epicId === e.id),
        })),
        ...(ticketsWithoutEpic.length > 0 || projectEpics.length === 0
          ? [{
              section: { id: NO_EPIC_ID, name: 'No epic', color: 'var(--border)', collapsed: noEpicCollapsed, epicId: null, isEpic: false },
              tickets: ticketsWithoutEpic,
            }]
          : []),
      ];

  function handleDragStart(event: DragStartEvent) {
    const id = String(event.active.id);
    if (id.startsWith(LANE_DRAG_PREFIX)) {
      const laneId = id.slice(LANE_DRAG_PREFIX.length);
      setActiveLane(sections.find(s => s.section.id === laneId)?.section ?? null);
      return;
    }
    setActiveTicket(tickets.find(t => t.id === id) ?? null);
  }

  async function handleLaneDrop(activeId: string, overId: string) {
    const fromId = activeId.slice(LANE_DRAG_PREFIX.length);
    const toId = overId.slice(LANE_DROP_PREFIX.length);
    if (fromId === toId) return;
    const from = epics.findIndex(e => e.id === fromId);
    const to = epics.findIndex(e => e.id === toId);
    if (from === -1 || to === -1) return;
    const next = [...epics];
    const [moved] = next.splice(from, 1);
    next.splice(to, 0, moved);
    setEpics(next);
    await api.reorderTags('epic', next.map(e => e.id));
  }

  async function handleToggleCollapse(section: Section) {
    if (!section.isEpic) { setNoEpicCollapsed(c => !c); return; }
    const collapsed = !section.collapsed;
    setEpics(prev => prev.map(e => (e.id === section.id ? { ...e, collapsed } : e)));
    // Viewers can collapse lanes for themselves, but it isn't saved.
    if (canEdit) await api.updateTag('epic', section.id, { collapsed });
  }

  async function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    setActiveTicket(null);
    setActiveLane(null);
    if (!over) return;

    if (String(active.id).startsWith(LANE_DRAG_PREFIX)) {
      await handleLaneDrop(String(active.id), String(over.id));
      return;
    }

    const ticket = tickets.find(t => t.id === active.id);
    const target = over.data.current as CellDropData | undefined;
    if (!ticket || target?.type !== 'cell') return;

    const updates: Partial<api.TicketFields> = {};
    if (target.status !== ticket.status) updates.status = target.status;
    if (target.epicId !== undefined && target.epicId !== (ticket.epicId ?? null)) updates.epicId = target.epicId;
    if (Object.keys(updates).length === 0) return;

    setTickets(prev => prev.map(t => (t.id === ticket.id ? { ...t, ...updates } : t)));
    await api.updateTicket(ticket.id, updates);
  }

  /** The labels or epics belonging to one project. */
  const projectTags = (kind: TagKind, projectId: string) =>
    (kind === 'label' ? labels : epics).filter(t => t.projectId === projectId);

  async function createTag(kind: TagKind, name: string, color?: string, projectId = activeProjectId): Promise<Tag> {
    if (!projectId) throw new Error('No active project');
    const tag = await api.createTag(kind, name, color ?? nextTagColor(projectTags(kind, projectId)), projectId);
    setTagsOf(kind)(prev => [...prev, tag]);
    return tag;
  }

  /** Turns a picker choice into a tag id, creating the tag if the user asked for a new one. */
  async function resolveTagChoice(kind: TagKind, choice: TagChoice, projectId: string): Promise<string | null> {
    if (choice.value === NEW_TAG) return (await createTag(kind, choice.newName.trim(), undefined, projectId)).id;
    return choice.value || null;
  }

  async function handleTicketSave(draft: TicketDraft) {
    if (!activeProjectId || !ticketDialog) return;
    const fields: api.TicketFields = {
      title: draft.title,
      description: draft.description,
      status: draft.status,
      priority: draft.priority,
      type: draft.type,
      // Drop any label deleted while the dialog was open.
      labelIds: draft.labelIds.filter(id => labels.some(l => l.id === id)),
      epicId: await resolveTagChoice('epic', draft.epic, ticketDialog.projectId),
    };
    const id = ticketDialog.id;
    setTickets(prev => prev.map(t => (t.id === id ? { ...t, ...fields } : t)));
    await api.updateTicket(id, fields);
    setTicketDialog(null);
  }

  async function handleAddTicket(section: Section, status: Status) {
    if (!activeProjectId) return;
    const ticket = await api.createTicket(activeProjectId, {
      title: 'New ticket',
      status,
      priority: 3,
      type: 'task',
      labelIds: [],
      epicId: section.epicId ?? null,
    });
    setTickets(prev => [...prev, ticket]);
    setTicketDialog(ticket);
  }

  async function handleTagSave(name: string, color: string) {
    if (!tagDialog) return;
    const { kind, tag } = tagDialog;
    if (!tag) {
      await createTag(kind, name, color);
    } else {
      await api.updateTag(kind, tag.id, { name, color });
      setTagsOf(kind)(prev => prev.map(t => (t.id === tag.id ? { ...t, name, color } : t)));
    }
    setTagDialog(null);
  }

  async function handleTagDelete(moveTo: string | null) {
    if (!tagDialog?.tag) return;
    const { kind, tag } = tagDialog;
    await api.deleteTag(kind, tag.id, moveTo);
    setTickets(prev => prev.map(t => retagTicket(t, kind, tag.id, moveTo)));
    setTagsOf(kind)(prev => prev.filter(t => t.id !== tag.id));
    setTagDialog(null);
  }

  function handleEditDelete(ticket: Ticket) {
    setTicketDialog(null);
    setTicketToDelete(ticket);
  }

  async function handleDeleteConfirm() {
    if (!ticketToDelete) return;
    await api.deleteTicket(ticketToDelete.id);
    clearTicketDraft(ticketToDelete.id);
    setTickets(prev => prev.filter(t => t.id !== ticketToDelete.id));
    setTicketToDelete(null);
  }

  function handleExport() {
    const data = tickets.map(t => ({
      ...t,
      key: ticketKey(t, projects),
      labelNames: labelsOf(t).map(l => l.name),
      epicName: epics.find(e => e.id === t.epicId)?.name,
      projectName: projects.find(p => p.id === t.projectId)?.name,
    }));
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'tickets.json';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleCreateProject() {
    const name = newProjectName.trim();
    if (!name) { closeNewProject(); return; }
    let project: Project;
    try {
      project = await api.createProject(name, newProjectPrefix.trim());
    } catch (err) {
      setNewProjectError(err instanceof Error ? err.message : 'Couldn’t add the project');
      return;
    }
    setProjects(prev => [...prev, project]);
    setActiveProjectId(project.id);
    closeNewProject();
  }

  async function handlePrefixSave(prefix: string) {
    if (!activeProjectId) return;
    const project = await api.updateProjectPrefix(activeProjectId, prefix);
    setProjects(prev => prev.map(p => (p.id === project.id ? project : p)));
    setPrefixOpen(false);
  }

  function renderCard(ticket: Ticket) {
    return (
      <TicketCard
        key={ticket.id}
        ticket={ticket}
        ticketKey={ticketKey(ticket, projects)}
        labels={labelsOf(ticket)}
        epic={ungrouped && ticket.epicId ? epicsById.get(ticket.epicId) : undefined}
        projectName={searching ? projectName(ticket.projectId) : undefined}
        activeLabelIds={activeFilter}
        onEdit={() => setTicketDialog(ticket)}
        onLabelClick={label => toggleLabelFilter(label.id)}
      />
    );
  }

  if (loading) {
    return <div className="loading">Loading…</div>;
  }

  const activeProject = projects.find(p => p.id === activeProjectId);
  const tagDialogCount = tagDialog?.tag
    ? tickets.filter(t => ticketUsesTag(t, tagDialog.kind, tagDialog.tag!.id)).length
    : 0;

  return (
    <DndContext
      sensors={canEdit ? sensors : NO_SENSORS}
      collisionDetection={collisionDetection}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => { setActiveTicket(null); setActiveLane(null); }}
    >
      <div className="board">

        <div className="project-tabs" onClick={e => e.stopPropagation()}>
          {projects.map(p => (
            <button
              key={p.id}
              className={`project-tab${!searching && p.id === activeProjectId ? ' active' : ''}`}
              onClick={() => { setActiveProjectId(p.id); setTicketDialog(null); setLabelFilter([]); setSearch(''); }}
            >
              {p.name}
            </button>
          ))}

          {!canEdit ? null : addingProject ? (
            <form
              className="project-tab-new-form"
              onSubmit={e => { e.preventDefault(); handleCreateProject(); }}
            >
              <input
                ref={newProjectInputRef}
                className="project-tab-input"
                value={newProjectName}
                onChange={e => setNewProjectName(e.target.value)}
                placeholder="Project name"
              />
              <input
                className="project-tab-input project-tab-input--prefix"
                value={newProjectPrefix}
                onChange={e => { setNewProjectPrefix(e.target.value.toUpperCase()); setNewProjectError(''); }}
                maxLength={6}
                placeholder="Prefix"
                aria-label="Ticket prefix (optional)"
              />
              <button type="submit" className="project-tab-confirm">✓</button>
              <button type="button" className="project-tab-cancel" onClick={closeNewProject}>✕</button>
              {newProjectError && <span className="form-error" role="alert">{newProjectError}</span>}
            </form>
          ) : (
            <button className="project-tab-add" onClick={() => setAddingProject(true)}>
              + New Project
            </button>
          )}

          <div className="board-toolbar">
            {activeProjectId && (
              <>
                {!searching && <div className="segmented" role="group" aria-label="Group by">
                  <span className="segmented-label">Group by</span>
                  {(['epic', 'none'] as const).map(value => (
                    <button
                      key={value}
                      className={`segmented-btn${groupBy === value ? ' active' : ''}`}
                      aria-pressed={groupBy === value}
                      onClick={() => changeGroupBy(value)}
                    >
                      {value === 'epic' ? 'Epic' : 'None'}
                    </button>
                  ))}
                </div>}
                {canEdit && !searching && <button className="export-btn" onClick={() => setLabelsOpen(true)}>Labels</button>}
                {canEdit && !searching && activeProject && (
                  <button className="export-btn" onClick={() => setPrefixOpen(true)}>Prefix: {activeProject.prefix}</button>
                )}
              </>
            )}
            <button className="export-btn" onClick={handleExport}>Export JSON</button>
          </div>
        </div>

        {activeProjectId === null ? (
          <div className="empty-board">
            <p>No projects yet.</p>
            {canEdit && <p>Click <strong>+ New Project</strong> to get started.</p>}
          </div>
        ) : (
          <>
            <div className="filter-bar">
              <input
                type="search"
                className="search-input"
                value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={e => { if (e.key === 'Escape') setSearch(''); }}
                placeholder="Search all projects"
                aria-label="Search ticket titles and descriptions in all projects"
              />
              {filterLabels.length > 0 && (
                <div className="label-filter" role="group" aria-label="Filter by label">
                  <span className="label-filter-title">Filter</span>
                  {filterLabels.map(label => {
                    const active = activeFilter.includes(label.id);
                    return (
                      <button
                        key={label.id}
                        className={`label-filter-chip${active ? ' active' : ''}`}
                        style={{ '--chip-color': label.color } as React.CSSProperties}
                        aria-pressed={active}
                        onClick={() => toggleLabelFilter(label.id)}
                      >
                        {label.name}
                        {/* Two projects can each have a label of the same name. */}
                        {filterLabels.some(l => l !== label && l.name === label.name) && ` · ${projectName(label.projectId)}`}
                      </button>
                    );
                  })}
                  {activeFilter.length > 0 && (
                    <button className="label-filter-clear" onClick={() => setLabelFilter([])}>
                      Clear
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="board-header">
              {STATUSES.map(s => (
                <div key={s.id} className="col-status">
                  {s.label}
                  <span className="col-count">
                    {shownTickets.filter(t => t.status === s.id).length}
                  </span>
                </div>
              ))}
            </div>

            <div className="board-body">
              {(searching || activeFilter.length > 0) && shownTickets.length === 0 ? (
                <div className="empty-board">
                  <p>No tickets match {!searching ? 'the selected labels' : activeFilter.length > 0 ? 'your search and the selected labels' : 'your search'}.</p>
                </div>
              ) : (
                sections.map(({ section, tickets: sectionTickets }, index) => (
                  <Swimlane
                    key={section.id}
                    section={section}
                    index={index}
                    tickets={sectionTickets}
                    headerless={ungrouped}
                    // No adding from search results: a new ticket wouldn't match.
                    canEdit={canEdit && !searching}
                    renderCard={renderCard}
                    onAddTicket={handleAddTicket}
                    onToggleCollapse={handleToggleCollapse}
                    onEdit={s => setTagDialog({ kind: 'epic', tag: epicsById.get(s.id) })}
                  />
                ))
              )}
              {canEdit && !searching && <div className="board-add-row">
                <div className="col-add">
                  <button className="add-ticket-btn" onClick={e => { e.stopPropagation(); setTagDialog({ kind: 'epic' }); }}>
                    + Add Epic
                  </button>
                </div>
              </div>}
            </div>
          </>
        )}
      </div>

      <DragOverlay>
        {activeTicket && (
          <TicketCard
            ticket={activeTicket}
            ticketKey={ticketKey(activeTicket, projects)}
            labels={labelsOf(activeTicket)}
            projectName={searching ? projectName(activeTicket.projectId) : undefined}
            isDragOverlay
          />
        )}
        {activeLane && (
          <SwimlaneHeader
            section={activeLane}
            count={sections.find(s => s.section.id === activeLane.id)?.tickets.length ?? 0}
            isOverlay
          />
        )}
      </DragOverlay>

      {ticketDialog && (
        <TicketDialog
          key={ticketDialog.id}
          ticket={ticketDialog}
          ticketKey={ticketKey(ticketDialog, projects)}
          labels={projectTags('label', ticketDialog.projectId)}
          epics={projectTags('epic', ticketDialog.projectId)}
          onClose={() => setTicketDialog(null)}
          onSave={handleTicketSave}
          onCreateLabel={name => createTag('label', name, undefined, ticketDialog.projectId)}
          onDelete={handleEditDelete}
          readOnly={!canEdit}
        />
      )}

      {labelsOpen && !tagDialog && (
        <ManageLabelsDialog
          labels={projectLabels}
          tickets={tickets.filter(t => t.projectId === activeProjectId)}
          onClose={() => setLabelsOpen(false)}
          onAdd={() => setTagDialog({ kind: 'label' })}
          onEdit={label => setTagDialog({ kind: 'label', tag: label })}
        />
      )}

      {tagDialog && (
        <TagDialog
          kind={tagDialog.kind}
          tag={tagDialog.tag}
          siblings={tagsOf(tagDialog.kind)}
          ticketCount={tagDialogCount}
          onClose={() => setTagDialog(null)}
          onSave={handleTagSave}
          onDelete={handleTagDelete}
        />
      )}

      {prefixOpen && activeProject && (
        <PrefixDialog project={activeProject} onClose={() => setPrefixOpen(false)} onSave={handlePrefixSave} />
      )}

      {ticketToDelete && (
        <DeleteConfirmDialog
          ticket={ticketToDelete}
          onCancel={() => setTicketToDelete(null)}
          onConfirm={handleDeleteConfirm}
        />
      )}
    </DndContext>
  );
}
