# HTML docs in docs mode

Discussed in conversation on 2026-12-13.

## Intent

During design work the user makes interactive HTML pages and keeps them
next to their markdown design docs, such as a `design-visual.html` beside
`design.md`. The pages are single files, with their CSS, JavaScript and
SVG inline. Docs mode renders
the markdown, but its doc list leaves the HTML pages out, so they have to be
opened in a separate browser tab. In docs mode, picking an HTML file should
show the live page in the doc panel, the same as a browser tab would.

## Goals

- The Docs palette lists `.html` and `.htm` files with the markdown files,
  by the same rule: tracked files, plus untracked files that aren't ignored.
- Opening one fills the doc panel with the page. Its HTML, CSS and
  JavaScript run, and it scrolls inside its own frame.
- Links to a section of the page (`href="#sim"`) scroll the page to it.
  Back scrolls it back and stays on the doc.
- The page runs sandboxed, as if it came from another site. It can't touch
  middleman's page or its storage. The browser hides middleman's API
  responses from it, and the server rejects its writes as cross-site.
  Like any other site, it can still send the API requests it can't read.

## Non-goals

- Comments, the gutter, highlighting, Review and Contents for HTML docs.
  The header keeps the back button, the path and the new-tab link.
- Pages that load files sitting next to them: images, a separate .js or
  .css file, data files. This covers self-contained pages, like all of the
  user's. Resources at absolute URLs, such as Google Fonts, load as usual.
- Popups, dialogs (`alert`), forms, downloads, and links that open a new
  tab. None of the user's pages use them.
- HTML files in the PR diff view. This is for docs mode only.

## Constraints

- The frame's sandbox is `allow-scripts` and nothing else. In particular,
  never `allow-same-origin`. With it, the page's scripts would run as
  middleman, whose API comments on and merges PRs with the user's token,
  and docs mode opens files from whatever branch a worktree has checked
  out.
- A file over the doc fetch's 2 MB cap shows the same "too large" message
  as the markdown view.

## Approaches

- **A frame filled from the file's text (`srcdoc`). Chosen.** The doc view
  already fetches a file's text, so this needs no new server route, only the
  HTML patterns in the server's file list. One catch, seen in Chromium,
  Firefox and WebKit: a `srcdoc` page resolves `#sim` against middleman's
  URL, so clicking such a link loads middleman inside the frame. Appending
  `<base href="about:srcdoc">` to the text fixes it in all three. The link
  then resolves against the page itself, the frame scrolls to the section,
  and Back scrolls it back.
- **A server route that serves the file at its own URL.** Links and sibling
  files would work without help, but it's a new route with its own path
  checks, for sibling files no page needs.
- **A `blob:` URL.** Links work without help, but the URL carries
  middleman's origin. The page would run as middleman if it were ever
  opened outside the frame, for example with Chrome's "Open frame in new
  tab".
- **Sanitized HTML in the panel, as the markdown view does.** Scripts would
  be stripped, so the pages wouldn't work.

## Design

- **The doc list.** `worktrees.MarkdownFiles` (`internal/worktrees/docs.go`)
  adds the `*.html` and `*.htm` pathspecs. The route stays
  `/worktrees/{id}/markdown-files`, and its description in the API now
  says it lists markdown and HTML files.
- **Which docs are HTML.** Those whose path ends in `.html` or `.htm`, in
  any case.
- **HtmlDocView**, a new component in `packages/ui/src/components/detail/`.
  - It fetches the file from the blob endpoint at the working tree, as the
    markdown view does.
  - It shows the markdown view's Loading, error and too-large states.
  - Once the file loads, it renders
    `<iframe sandbox="allow-scripts" srcdoc=...>` with
    `<base href="about:srcdoc">` appended to the file's text. The frame's
    title is the doc's path.
  - The frame fills the panel. Its background is `Canvas`, the browser's
    default page color in middleman's color scheme: white in the light
    theme, dark in the dark one. A browser tab shows that behind a page
    that sets no background. The frame inherits middleman's color scheme,
    so a page written for both schemes (`color-scheme: light dark`)
    follows middleman's theme.
- **DocReviewSurface.** For an HTML doc it renders HtmlDocView in place of
  RenderedMarkdownView, and hides Contents and Review.

## Calls I made

- The route keeps its name, `markdown-files`, so the API keeps its shape.
- The server matches `.html` and `.htm` case-sensitively, as it does the
  markdown patterns. The frontend's HTML check ignores case, so a
  `FOO.HTML` opened by URL still renders as a page.
- The frame's background is `Canvas`. It was a fixed white, but in the
  dark theme that showed a dark-scheme page that sets no background as
  light text on white. The final review suggested forcing
  `color-scheme: light` on the frame instead. That would turn pages
  written for both schemes light in the dark theme, and the user's pages
  are written that way.

## Known limit

Once focus is inside the page, keys go to the page, so middleman's keyboard
shortcuts don't fire until the user clicks outside it. Accepted in
conversation.
