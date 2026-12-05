# Doc contents popover

Approved in conversation on 2026-12-04.

## Intent

In docs mode, moving between sections of a long doc means scrolling,
or scrolling back to the top to find a link. A Contents button in the
doc header opens a popover that lists the doc's sections, and clicking
one jumps to it. The header sits above the doc's scroll area, so the
list is one click away from anywhere in the doc, and opening it doesn't
move the doc.

## Goals

- A `Contents` button in the doc header, between the file path and
  `Review (N)`. It is disabled until the doc renders, and when the doc
  has no headings.
- The popover lists the doc's headings three levels deep, counted from
  the doc's top heading level. A doc whose sections start at `##` lists
  `##` through `####`. Entries are indented by level and shown as plain
  text. A long list scrolls inside the popover.
- Clicking an entry closes the popover and smooth-scrolls the doc to
  that heading. The jump goes into the URL and history, as a link does,
  so Back returns to where you were. The first version left the URL
  alone, the same as an in-doc `#` link did then. See
  `2026-12-04-doc-anchor-history-design.md`.
- Escape or a click outside closes the popover. Escape must not also
  leave the doc: App.svelte sends every unclaimed Escape back to the PR
  list.
- When the popover opens, the entry for the section you're in is
  highlighted and scrolled into view within the list. The section you're
  in is the last listed heading at or above the top of the doc's visible
  area, with two exceptions:
  - After a jump from the list, it is the section jumped to, while that
    heading is in view and until a wheel, touch scroll or key press
    moves the doc. Near the doc's end a heading can't reach the top of
    the view.
  - At the very start of a doc that opens with a heading (no text before
    it), it is that first section, even though padding keeps the heading
    just below the top.
- The list is built the first time the popover opens and kept while you
  stay on that doc. Opening a doc renders it fresh from disk, so each
  visit builds a new list.
- Flyby fix, added at the user's request: a heading named after a page
  property, such as `## Links` or `## Title`, keeps its anchor id. In-doc
  `#` links to such a heading did nothing before this fix. The fix
  applies wherever this view renders markdown, including the diff view's
  rendered toggle, which has the same bug.

## Non-goals

- No server, API, or schema changes.
- No Contents button in the diff view's rendered-markdown toggle.
- No keyboard shortcut.
- No live tracking of the current section while the popover is open.

## Anti-goals

- Opening the popover must not scroll or otherwise move the doc.
- A heading that renders in the doc must not be missing from the list.

## Constraints

- Headings keep the existing github-slugger-compatible ids from
  `headingSlug.ts`. This feature adds no slugging of its own.
- DOMPurify's DOM-clobbering protection (`SANITIZE_DOM`, on by default)
  strips an id that names a property of `document` or of a `<form>`:
  `title`, `name`, `links`, `images`, `location`, `target`, `action`,
  `style`, `hidden`, `submit`, and others. The flyby fix exempts
  headings. A heading's id can't clobber either object: a document
  exposes only `embed`, `form`, `iframe`, `img`, and `object` elements by
  name or id, and a form exposes only its own form controls. Every other
  element keeps the check.
- A heading can still have no id, for example one written as raw HTML
  (`<h2>Appendix</h2>`). So the list works from the heading elements,
  not from their ids.
- Rendered headings also contain UI that isn't heading text: the `L<n>`
  line badge (`.rmd-line`) and the hover comment and ask buttons
  (`.rmd-line-actions`). Entry text leaves both out.
- Headings inside a blockquote, a list item, a collapsible `<details>`
  section, or a comment card aren't listed. Narrow layouts inject comment
  cards into the body. A closed `<details>` would make a jump show
  nothing. Headings nested in other wrappers, such as a README's centered
  title block, are listed. A heading that is only an image reads as the
  image's alt text. (Set by the final review. The first version listed
  only the body's direct children, which dropped wrapped titles and broke
  the anti-goal above.)

## Approaches

1. **Read the rendered headings from the doc body (chosen).** The
   rendered doc is what the reader sees. Its heading elements are the
   scroll targets, their ids are exactly what survived sanitizing, and
   reading them when the popover first opens is what was asked for. It
   needs one small seam: RenderedMarkdownView tells its host when the
   doc body has rendered.
2. **Collect the headings during the render pass.** RenderedMarkdownView
   already computes each heading's depth and id, so it could hand the
   list to its host. That builds the list on every render instead of on
   first open, its ids don't show what DOMPurify stripped, and the host
   still needs the elements to scroll to and to find the current
   section.
3. **Lex the markdown source again.** That duplicates the renderer's
   slug assignment, which would then have to stay in step with it, and
   it still needs DOM lookups to scroll.

## Decided in conversation

- The button goes in the doc header, next to the file path and
  `Review (N)`.
- Three levels deep.
- The list is built on first open and kept for the visit. The first ask
  was to keep it until the page is refreshed. That changed with the
  user's OK because each visit renders the doc fresh from disk, so a
  list kept longer could show headings that have since changed.
- The current-section highlight was my addition, approved with the
  design.

## My calls

- An entry is a link (`href="#<id>"`) when its heading has an id, so a
  modified click opens the section in a new tab, as other doc links do.
  A heading with no id gets a button that looks the same.
- After a jump or an Escape, focus returns to the Contents button,
  without scrolling.
- The popover is right-aligned under the button, at most 480px or 60vh
  tall. Its z-index is 20: above the doc's gutter and composer layers,
  which go up to 10, and below the review panel at 50.
- The e2e tests go in the mocked suite (`frontend/tests/e2e`), like
  every docs-mode test, because `tests/e2e-full` has no local-worktree
  fixture. CI runs only `e2e-full`, so these tests run locally.
