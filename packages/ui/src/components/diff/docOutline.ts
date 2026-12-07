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

// Headings inside these aren't part of the doc's outline: quoted text, list
// items, collapsible sections (a jump into a closed one shows nothing), and
// the comment cards that narrow layouts insert into the body.
const NOT_OUTLINE = "blockquote, li, details, .rmd-thread-wrap";

// The rendered doc body's headings, in document order. A heading wrapped in
// another element, such as a README's centered title block, still counts.
export function readHeadings(body: HTMLElement): DocHeading[] {
  const headings: DocHeading[] = [];
  for (const el of Array.from(body.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"))) {
    if (insideNonOutline(el, body)) continue;
    const text = headingText(el);
    if (!text) continue;
    headings.push({ el, depth: Number(el.tagName.charAt(1)), id: el.id, text });
  }
  return headings;
}

// Whether something between the heading and the body keeps it out of the
// outline. Only the body's own content counts, not the page around it.
function insideNonOutline(el: HTMLElement, body: HTMLElement): boolean {
  for (let node = el.parentElement; node && node !== body; node = node.parentElement) {
    if (node.matches(NOT_OUTLINE)) return true;
  }
  return false;
}

// The heading's text without the view's UI, whitespace collapsed. A heading
// that is only an image, such as a logo, reads as the image's alt text.
function headingText(el: HTMLElement): string {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const ui of Array.from(copy.querySelectorAll(HEADING_UI))) ui.remove();
  const collapse = (s: string) => s.replace(/\s+/g, " ").trim();
  return (
    collapse(copy.textContent ?? "") ||
    collapse(Array.from(copy.querySelectorAll("img"), (img) => img.alt).join(" "))
  );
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
