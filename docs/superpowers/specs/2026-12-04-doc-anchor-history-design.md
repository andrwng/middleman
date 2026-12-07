# Doc anchor history

Approved in conversation on 2026-12-04.

## Intent

In docs mode, a jump within a doc scrolled to the section without
touching the URL. That covered a Contents entry and a link to a section of
the same doc. Back couldn't return you to where you were before the jump.
The user expected these jumps to act like clicking a link, which changes
the URL. Docs mode is for working inside one doc, moving between its
sections and commenting on it, so Back should retrace your jumps within
the doc.

## Goals

- A Contents jump puts the section in the URL (`?path=README.md#setup`)
  and adds a history entry. So does a link to a section of the same doc,
  written either as `#setup` or as `README.md#setup` inside README.md. A
  Contents entry for a heading with no id adds an entry too, with no
  section in the URL.
- Back and Forward within the doc return you to exactly where you were at
  each step, including any scrolling you did after a jump. The doc is not
  fetched or rendered again.
- Reloading or opening such a URL lands on its section, as before.
- Unchanged:
  - the Contents popover's tabbing, focus, Escape, and highlight;
  - modified clicks, which open a new tab;
  - links to other docs;
  - the diff view's rendered markdown, where a same-doc link still
    scrolls without touching the URL.

## Non-goals

- Restoring your exact position when Back takes you to a different doc.
  You land on the section in its URL, or at the top.
- Fewer Back presses to leave a doc. Each jump is one press, as on any web
  page, and the user doesn't leave docs with Back.
- Changing how two links to the same doc behave: one with no section
  (`README.md` inside README.md), and one to a section that doesn't exist.

## Constraints

- The doc scrolls in its own panel (`.doc-body`). Browsers restore only
  the page's own scroll position on Back, so docs mode saves each entry's
  position in `history.state` and restores it itself.
- The router parses a new route object on every Back and Forward. Every
  effect that reads the route runs again, so the doc is fetched and
  rendered again from the top. That is what made a same-doc link jump to
  the top in July. A history step that changes only the URL's fragment
  stays on the same page, as it does in a browser, so it must not count
  as a route change.

## Approaches

1. **History entries plus a saved scroll position per entry (chosen).**
   Jumps act like links, and Back returns you to the exact spot.
2. **Replace the URL only, without adding history entries.** The address
   bar shows the section, but Back still leaves the doc, which misses the
   point.
3. **Let the browser follow the link itself.** Back wouldn't restore the
   panel's scroll position. Contents entries for headings with no id have
   no link for the browser to follow.

## My calls

- The scroll position is saved shortly after you stop scrolling, and
  again just before each jump. The entry you leave always holds your
  spot.
- Back and Forward restore the position instantly, as a browser does. A
  jump still scrolls smoothly.
- An entry with no saved position falls back to its section. An entry
  with neither leaves the doc where it is.
