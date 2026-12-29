import type { Ticket } from './types';

// Markdown images and links: keep the alt text or link text, drop the address,
// so that searching "png" or "http" doesn't match what nobody can see.
const MARKDOWN_LINK = /!?\[([^\]]*)\]\([^)]*\)/g;

// A "quoted phrase" (the closing quote may not be typed yet), or a bare word.
const TERM = /"([^"]*)"?|[^\s"]+/g;

/** Lower-cased, with runs of spaces and line breaks as one space, so phrases match across lines. */
function normalise(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ');
}

/** The words and quoted phrases being searched for. None = not searching. */
export function searchTerms(query: string): string[] {
  // Some keyboards type curly quotes.
  return [...query.replace(/[“”]/g, '"').matchAll(TERM)]
    .map(match => normalise(match[1] ?? match[0]).trim())
    .filter(Boolean);
}

// A term that looks like a ticket key.
const KEY_TERM = /^[a-z][a-z0-9]{0,5}-\d+$/;

/** Whether every term appears somewhere in the ticket's title or description, or is its key. */
export function ticketMatches(ticket: Ticket, terms: string[], key?: string): boolean {
  // Title and description are searched apart, so a phrase can't run from one into the other.
  const fields = [ticket.title, (ticket.description ?? '').replace(MARKDOWN_LINK, '$1')].map(normalise);
  // A key matches whole, so that DW-4 doesn't also find DW-42.
  return terms.every(term =>
    (KEY_TERM.test(term) && term === key?.toLowerCase()) || fields.some(field => field.includes(term))
  );
}
