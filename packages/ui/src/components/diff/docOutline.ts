// docOutline.ts
// The section outline behind docs mode's Contents popover, read from the
// rendered doc. The list works from the heading elements, not their ids:
// a heading can have none (one written as raw HTML, for example), and the
// element is what gets scrolled to anyway.

export interface DocHeading {
  // The rendered heading: what a jump scrolls into view.
  el: HTMLElement;
  // 1 for h1 through 6 for h6.
  depth: number;
  // The anchor id, or "" when the heading has none.
  id: string;
  // The heading's text as the reader sees it.
  text: string;
}

export interface OutlineEntry extends DocHeading {
  // Indent level: 0 for the doc's top heading level.
  level: number;
}

// How many heading levels the outline lists, counted from the doc's top level.
export const OUTLINE_LEVELS = 3;

// How far below the top of the view a heading may sit and still count as the
// section you're in. Covers the sub-pixel offset a jump can leave behind.
export const CURRENT_TOLERANCE_PX = 4;

// The doc view puts UI inside every heading: the L<n> line badge and the hover
// comment and ask buttons. None of it is heading text.
const HEADING_UI = ".rmd-line, .rmd-line-actions";

// The headings that are direct children of the rendered doc body, in order.
// Nested ones are left out: they belong to a blockquote or list, or to a
// comment card that narrow layouts insert into the body.
export function readHeadings(body: HTMLElement): DocHeading[] {
  const headings: DocHeading[] = [];
  for (const el of Array.from(body.children)) {
    const match = /^H([1-6])$/.exec(el.tagName);
    if (!match || !(el instanceof HTMLElement)) continue;
    const copy = el.cloneNode(true) as HTMLElement;
    for (const ui of Array.from(copy.querySelectorAll(HEADING_UI))) ui.remove();
    const text = (copy.textContent ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    headings.push({ el, depth: Number(match[1]), id: el.id, text });
  }
  return headings;
}

// The headings within `levels` of the doc's top level, each with its indent
// level. A doc whose sections start at h2 lists h2 through h4.
export function buildOutline(headings: DocHeading[], levels = OUTLINE_LEVELS): OutlineEntry[] {
  if (headings.length === 0) return [];
  const top = Math.min(...headings.map((h) => h.depth));
  return headings
    .filter((h) => h.depth < top + levels)
    .map((h) => ({ ...h, level: h.depth - top }));
}

// The index of the section you're in: the last entry whose top (in document
// order) is at or above the top of the view. -1 while the view is above the
// first entry.
export function currentEntryIndex(tops: number[], viewTop: number): number {
  let current = -1;
  for (let i = 0; i < tops.length; i++) {
    if (tops[i]! <= viewTop + CURRENT_TOLERANCE_PX) current = i;
  }
  return current;
}
