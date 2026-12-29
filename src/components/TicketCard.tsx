import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import type { Ticket, Tag } from '../types';
import PriorityIcon from './PriorityIcon';
import TicketTypeIcon from './TicketTypeIcon';

interface Props {
  ticket: Ticket;
  labels: Tag[];
  /** Shown only in the ungrouped view, where the section doesn't already say it. */
  epic?: Tag;
  /** Shown only in search results, which mix projects. */
  projectName?: string;
  /** e.g. DW-42. */
  ticketKey?: string;
  isDragOverlay?: boolean;
  /** Labels currently used as a board filter, highlighted on the card. */
  activeLabelIds?: string[];
  onEdit?: () => void;
  onLabelClick?: (label: Tag) => void;
}

export default function TicketCard({ ticket, labels, epic, projectName, ticketKey, isDragOverlay = false, activeLabelIds = [], onEdit, onLabelClick }: Props) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: ticket.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform) }}
      className={[
        'ticket-card',
        ticket.type === 'bug' ? 'ticket-card--bug' : '',
        isDragging ? 'dragging' : '',
        isDragOverlay ? 'overlay' : '',
      ].filter(Boolean).join(' ')}
      onClick={e => { e.stopPropagation(); if (!isDragOverlay) onEdit?.(); }}
      {...listeners}
      {...attributes}
    >
      {projectName && <div className="ticket-project">{projectName}</div>}
      <div className="ticket-header">
        <span className="ticket-title">{ticket.title}</span>
        <PriorityIcon priority={ticket.priority} />
      </div>
      <div className="ticket-footer">
        <div className="ticket-tags">
          {ticketKey && <span className="ticket-key">{ticketKey}</span>}
          {labels.map(label => (
            <span
              key={label.id}
              className={`ticket-badge${onLabelClick ? ' clickable' : ''}${activeLabelIds.includes(label.id) ? ' active' : ''}`}
              style={{ backgroundColor: label.color, outlineColor: label.color }}
              title={onLabelClick ? `Filter by ${label.name}` : undefined}
              onClick={onLabelClick && (e => { e.stopPropagation(); onLabelClick(label); })}
            >
              {label.name}
            </span>
          ))}
          {epic && (
            <span className="ticket-epic" style={{ borderLeftColor: epic.color }}>
              {epic.name}
            </span>
          )}
        </div>
        <div className="ticket-icons">
          <TicketTypeIcon type={ticket.type ?? 'task'} />
        </div>
      </div>
    </div>
  );
}
