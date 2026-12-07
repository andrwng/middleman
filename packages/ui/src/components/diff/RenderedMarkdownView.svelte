<script module lang="ts">
  import DOMPurify from "dompurify";

  // This view's own DOMPurify instance, so its hook reaches no other
  // sanitize call in the app. Docs mode and the diff view's rendered
  // markdown both render through it.
  //
  // DOMPurify's DOM-clobbering check drops an id that names a property of
  // `document` or of a `<form>`: title, name, links, target, style, and
  // more. That took the anchor off headings such as "## Links", so in-doc
  // links to them did nothing. A heading's id can't clobber either object.
  // A document exposes only embed, form, iframe, img and object elements by
  // name or id, and a form only its form controls and images. So headings
  // keep their ids, and every other element keeps the check. Any id stays
  // reachable through window's named access, as DOMPurify already allows
  // for every id it keeps.
  //
  // forceKeepAttr skips every later check on that attribute, FORBID_ATTR
  // included, so the hook must keep the id and nothing else.
  const docPurify = DOMPurify();
  docPurify.addHook("uponSanitizeAttribute", (node, data) => {
    if (data.attrName === "id" && /^H[1-6]$/.test(node.nodeName)) data.forceKeepAttr = true;
  });
</script>

<script lang="ts">
  import { Marked, type Token, type Tokens } from "marked";
  import {
    wrapInlineTokens,
    wrapCodeBlock,
    anchorOverlapsBlock,
    type AnchorSide,
    type AnchorRange,
  } from "./renderedMarkdownAnchors";
  import { mount, unmount, untrack } from "svelte";
  import DiffComposer from "./DiffComposer.svelte";
  import AIAskComposer from "./AIAskComposer.svelte";
  import ReviewCommentCard from "./ReviewCommentCard.svelte";
  import PendingCommentCard from "./PendingCommentCard.svelte";
  import AIThreadCard from "./AIThreadCard.svelte";
  import ReviewThreadCard from "./ReviewThreadCard.svelte";
  import CommentGutter, { type GutterEntry, type CardSpec as GutterCardSpec } from "./CommentGutter.svelte";
  import { clampGutterWidth } from "./gutterStack";
  import { crossDocTarget } from "./docLinks";
  import { uniqueSlug } from "./headingSlug";
  import { getStores } from "../../context.js";

  // Renders a markdown file at a given SHA inside the diff surface,
  // annotated with sparse source-line markers.
  //
  // The whole file is rendered as one HTML blob so block-level
  // typography (h*/p/ul/blockquote/pre margin collapse, list nesting,
  // table layout) matches what any reader expects from a standard
  // markdown renderer. The annotations are layered on top:
  //   - Headings get an inline L<n> badge appended after the title
  //     text — small monospace, faint, right-aligned.
  //   - Top-level blocks whose source-line range overlapped a changed
  //     hunk get a left accent bar via a post-mount class.
  //
  // The "compute changed blocks by walking the lexer separately,
  // then locate them in the DOM by position" trick is what lets us
  // keep natural typography while still surfacing per-block change
  // signal — marked.parser([token]) per block would render the same
  // HTML but break margin collapse, which is what made the earlier
  // version's spacing read as off.
  //
  // commentLayout controls how comment cards are rendered:
  //   "inline" (default): cards are injected as .rmd-thread-wrap elements
  //                       directly after each block in the body.
  //   "gutter": cards are rendered in a right-side CommentGutter column.
  //             Below max-width:720px the view falls back to inline mode.

  export interface RenderedHunk {
    new_start: number;
    new_count: number;
  }

  interface Props {
    owner: string;
    name: string;
    number: number;
    path: string;
    sha: string;
    hunks: RenderedHunk[];
    commentLayout?: "inline" | "gutter";
    // Doc-mode cross-document links: docHref builds the (new-tab) href for a
    // target worktree path; openDoc navigates to it client-side. When both are
    // set, relative markdown links are rewritten to open in the doc view.
    docHref?: (targetPath: string) => string;
    openDoc?: (targetPath: string, fragment?: string) => void;
    // Source lines (1-based, RIGHT/new side) that differ from HEAD — i.e. not
    // yet committed. When set, each rendered per-line anchor span whose line
    // is a member gets a highlight class (see the dedicated $effect below).
    uncommittedLines?: Set<number>;
    // Called with the doc body once its HTML is in the DOM, and again only if
    // the doc renders again. Comment and card updates don't count.
    onrendered?: (body: HTMLElement) => void;
    // Docs mode: called with a section's id just before a link to a section
    // of this doc scrolls there, so the host can record the jump in history.
    // Unset in the diff view, where such a link only scrolls.
    onsectionjump?: (id: string) => void;
  }

  const {
    owner,
    name,
    number,
    path,
    sha,
    hunks,
    commentLayout = "inline",
    docHref,
    openDoc,
    uncommittedLines,
    onrendered,
    onsectionjump,
  }: Props = $props();

  const {
    diff: diffStore,
    ai: aiStore,
    detail: detailStore,
    reviewThreads: reviewThreadsStore,
  } = getStores();

  let raw = $state<string | null>(null);
  let truncated = $state(false);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let fetchSeq = 0;

  let bodyEl: HTMLDivElement | undefined = $state();
  // Root element — used for bounding-rect offset math in gutter mode.
  let viewEl: HTMLDivElement | undefined = $state();

  // The rendered view always represents the new (right) side of the diff.
  const renderedSide: AnchorSide = "RIGHT";

  let rangeSnapshot = $state<AnchorRange | null>(null);
  let openComposerKey = $state<string | null>(null);
  // Tracks which block index (into bodyEl.children) is the active target for
  // the composer so we can position the overlay next to it.
  let activeBlockIdx = $state<number | null>(null);
  // CSS top offset (px) for the positioned composer overlay, relative to
  // .rmd-view. Updated by the positioning effect below.
  let composerTop = $state<number | null>(null);

  // Narrow-mode flag: true when the view is too narrow to show a right gutter
  // (below ~720px). In narrow mode, gutter layout falls back to inline.
  let narrowMode = $state(false);

  // GutterEntry[] for gutter mode — rebuilt whenever cards or the doc changes.
  let gutterEntries = $state<GutterEntry[]>([]);

  // Cross-linking: the key of the block/card pair currently hovered (from
  // either side). Used to highlight the matching block and gutter card together
  // so a floating card is traceable to its source text.
  let highlightedKey = $state<string | null>(null);

  // Toggle .rmd-block--linked on the block matching highlightedKey. Re-runs when
  // the hover changes; each block's data-gutter-key is assigned during the walk.
  $effect(() => {
    if (!bodyEl) return;
    const key = highlightedKey;
    for (const node of bodyEl.querySelectorAll<HTMLElement>("[data-block-key]")) {
      node.classList.toggle("rmd-block--linked", key !== null && node.dataset.blockKey === key);
    }
  });

  // Smooth-scroll a gutter card's source block into view (its jump button).
  function scrollToBlock(key: string) {
    bodyEl
      ?.querySelector<HTMLElement>(`[data-block-key="${key}"]`)
      ?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  // Escape text for safe interpolation into HTML element content.
  function escapeHtml(s: string): string {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  // Same-document anchor links (href="#slug") scroll to the target heading
  // instead of letting the browser jump to the top. Headings carry slug ids
  // (see the heading renderer); other links (external, cross-doc) are untouched.
  function onDocClick(e: MouseEvent) {
    // Let the browser handle modified/middle clicks (new tab, window, etc.).
    if (
      e.defaultPrevented ||
      e.button !== 0 ||
      e.metaKey ||
      e.ctrlKey ||
      e.shiftKey ||
      e.altKey
    ) {
      return;
    }
    const a = (e.target as HTMLElement).closest("a");
    if (!a || !bodyEl) return;
    // Cross-document link → open the target doc in docs mode (client-side).
    // A link to a section of this same doc jumps there instead, as `#id`
    // does, rather than opening the doc again.
    const docPath = a.dataset.docPath;
    if (docPath && openDoc) {
      e.preventDefault();
      const fragment = a.dataset.docFragment;
      const id = docPath === path && fragment ? decodeFragment(fragment) : null;
      const section = id === null ? null : sectionById(id);
      if (id !== null && section) {
        jumpTo(section, id);
      } else {
        openDoc(docPath, fragment);
      }
      return;
    }
    // Same-document anchor → scroll to the section.
    const href = a.getAttribute("href");
    if (!href || href.length < 2 || !href.startsWith("#")) return;
    const id = decodeFragment(href.slice(1));
    const target = id === null ? null : sectionById(id);
    if (id === null || !target) return;
    e.preventDefault();
    jumpTo(target, id);
  }

  // Scroll to a section of this doc. In docs mode the host first records the
  // jump in history.
  function jumpTo(target: Element, id: string): void {
    onsectionjump?.(id);
    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // A URL fragment as an element id, or null when its escapes are malformed.
  function decodeFragment(fragment: string): string | null {
    try {
      return decodeURIComponent(fragment);
    } catch {
      return null;
    }
  }

  // The element in the doc body with this id, or null.
  function sectionById(id: string): Element | null {
    // Attribute selector (with the two chars that break a quoted value escaped)
    // rather than CSS.escape, which isn't available in every environment.
    return bodyEl?.querySelector(`[id="${id.replace(/["\\]/g, "\\$&")}"]`) ?? null;
  }

  $effect(() => {
    const el = bodyEl;
    if (!el) return;
    el.addEventListener("click", onDocClick);
    return () => el.removeEventListener("click", onDocClick);
  });

  // Doc mode (docHref set): rewrite relative markdown links so they point at
  // the doc route. A plain click opens the target in docs mode (onDocClick); a
  // modified/middle click opens it in a new tab natively. Re-runs when the doc
  // content or current path changes.
  $effect(() => {
    void raw;
    if (!bodyEl || !docHref) return;
    for (const a of bodyEl.querySelectorAll<HTMLAnchorElement>("a[href]")) {
      if (a.dataset.docPath) continue;
      const target = crossDocTarget(path, a.getAttribute("href"));
      if (!target) continue;
      a.dataset.docPath = target.path;
      if (target.fragment) a.dataset.docFragment = target.fragment;
      a.setAttribute(
        "href",
        docHref(target.path) + (target.fragment ? `#${target.fragment}` : ""),
      );
    }
  });

  // On render (fresh load or cross-doc navigation), scroll to the section named
  // by window.location.hash — e.g. arriving at a `?path=X#section` URL, or a
  // cross-doc link that carried a #fragment. Runs after the doc renders (raw)
  // so the target heading's slug id exists.
  $effect(() => {
    void raw;
    if (!bodyEl) return;
    let cancelled = false;
    const scrollToHash = () => {
      if (cancelled || !bodyEl) return;
      const hash = window.location.hash;
      if (hash.length < 2) return;
      const id = decodeFragment(hash.slice(1));
      if (id !== null) sectionById(id)?.scrollIntoView({ block: "start" });
    };
    // Defer past layout so a just-rendered (possibly tall) doc scrolls to the
    // correct offset — two frames = after the next layout+paint.
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(scrollToHash));
    } else {
      scrollToHash();
    }
    return () => {
      cancelled = true;
    };
  });

  // Tell the host the doc body has rendered. Effects run after the DOM
  // updates, so the body already holds the new HTML. Depends on the doc and
  // the body element only, so cards and comments don't re-fire it. The call
  // is untracked: whatever the host reads in its handler must not become a
  // dependency here, or a handler that writes state it reads would loop.
  $effect(() => {
    void doc;
    const body = bodyEl;
    if (!body || !onrendered) return;
    untrack(() => onrendered(body));
  });

  // Mermaid diagrams: ```mermaid code blocks are emitted as .rmd-mermaid
  // placeholders by the code renderer above. Here we lazy-load mermaid (it is
  // heavy, so it loads only for docs that actually use it) and replace each
  // source <pre> with the rendered SVG. Strict security; theme follows the app.
  let mermaidMod: (typeof import("mermaid"))["default"] | null = null;
  let mermaidSeq = 0;

  async function loadMermaid() {
    if (!mermaidMod) {
      const mod = await import("mermaid");
      mermaidMod = mod.default;
      mermaidMod.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: document.documentElement.classList.contains("dark") ? "dark" : "default",
      });
    }
    return mermaidMod;
  }

  async function renderMermaidDiagrams() {
    if (!bodyEl) return;
    const pending = Array.from(bodyEl.querySelectorAll<HTMLElement>(".rmd-mermaid")).filter(
      (h) => !h.dataset.mermaidDone,
    );
    if (pending.length === 0) return;
    const mermaid = await loadMermaid();
    for (const holder of pending) {
      if (holder.dataset.mermaidDone) continue;
      holder.dataset.mermaidDone = "1";
      const src = holder.querySelector(".rmd-mermaid__src")?.textContent ?? "";
      try {
        // parse (suppressErrors) avoids mermaid injecting an error graphic on
        // bad syntax; we keep the source visible as a readable fallback instead.
        if ((await mermaid.parse(src, { suppressErrors: true })) === false) {
          throw new Error("invalid mermaid syntax");
        }
        const { svg } = await mermaid.render(`rmd-mermaid-${mermaidSeq++}`, src);
        if (!holder.isConnected) return; // doc changed mid-render; discard
        const fig = document.createElement("div");
        fig.className = "rmd-mermaid__svg";
        fig.innerHTML = svg;
        holder.querySelector(".rmd-mermaid__src")?.replaceWith(fig);
      } catch {
        holder.classList.add("rmd-mermaid--error");
      }
    }
  }

  $effect(() => {
    // Reading raw re-runs this when the document content changes (after the
    // @html re-renders); then we render any (new) mermaid blocks.
    if (!bodyEl || raw === null) return;
    void renderMermaidDiagrams();
  });

  // Horizontally-resizable gutter width. Persisted across reloads; the divider
  // (drag handle) drives this and the .rmd-view --rmd-gutter-width CSS var.
  const GUTTER_WIDTH_KEY = "rmd-gutter-width";
  const DEFAULT_GUTTER_WIDTH = 280;
  function loadGutterWidth(): number {
    try {
      const v = Number(localStorage.getItem(GUTTER_WIDTH_KEY));
      if (Number.isFinite(v) && v > 0) return v;
    } catch {
      /* localStorage unavailable — fall through to default */
    }
    return DEFAULT_GUTTER_WIDTH;
  }
  let gutterWidth = $state(loadGutterWidth());
  let resizing = $state(false);
  let resizeStartX = 0;
  let resizeStartWidth = 0;

  function startResize(e: PointerEvent) {
    resizing = true;
    resizeStartX = e.clientX;
    resizeStartWidth = gutterWidth;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function moveResize(e: PointerEvent) {
    if (!resizing) return;
    // Dragging the divider left (toward the body) widens the gutter.
    const delta = resizeStartX - e.clientX;
    gutterWidth = clampGutterWidth(resizeStartWidth + delta, viewEl?.clientWidth ?? 0);
  }
  function endResize(e: PointerEvent) {
    if (!resizing) return;
    resizing = false;
    try {
      localStorage.setItem(GUTTER_WIDTH_KEY, String(Math.round(gutterWidth)));
    } catch {
      /* localStorage unavailable — width still applies for this session */
    }
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
  }

  function findBlockIdx(start: number, end: number): number | null {
    for (const [idx, range] of doc.blockRangeByIdx) {
      if (range[0] === start && range[1] === end) return idx;
    }
    return null;
  }

  // Resolve the idx-th content block element (skipping injected thread wraps).
  function blockElAt(idx: number | null): HTMLElement | null {
    if (idx === null || !bodyEl) return null;
    let original = 0;
    for (const child of Array.from(bodyEl.children) as HTMLElement[]) {
      if (child.classList.contains("rmd-thread-wrap")) continue;
      if (original === idx) return child;
      original++;
    }
    return null;
  }

  // CSS top offset (px) of a block's TOP edge relative to .rmd-view. Uses a
  // bounding-rect delta so the offset is correct regardless of intermediate
  // positioning contexts — avoids the double-count bug that arose from adding
  // bodyEl.offsetTop + target.offsetTop when .rmd-body is statically positioned
  // (target.offsetTop is already relative to .rmd-view in that case). Gutter
  // cards/composers align to this so a card sits beside the START of its block.
  function computeBlockTop(idx: number | null): number | null {
    const target = blockElAt(idx);
    if (!target || !viewEl) return null;
    const targetRect = target.getBoundingClientRect();
    const viewRect = viewEl.getBoundingClientRect();
    return targetRect.top - viewRect.top + viewEl.scrollTop;
  }

  // CSS top offset of a block's BOTTOM edge — used by the inline composer
  // overlay (.rmd-composer-wrap), which sits just below its block.
  function computeBlockBottom(idx: number | null): number | null {
    const target = blockElAt(idx);
    const top = computeBlockTop(idx);
    return target && top !== null ? top + target.offsetHeight : null;
  }

  function openComposerForBlock(start: number, end: number): void {
    // (start, end) is the block's half-open [start, end) source-line range.
    // The persisted anchor endLine must be the block's last real line
    // (end - 1, inclusive), because anchorOverlapsBlock treats the anchor as
    // inclusive — storing the raw exclusive end would make the anchor also
    // match the next abutting block and double-render the card. The key and
    // findBlockIdx below intentionally keep the raw half-open end.
    rangeSnapshot = { startLine: start, endLine: end - 1, side: renderedSide };
    openComposerKey = `${end}:${renderedSide}`;
    activeBlockIdx = findBlockIdx(start, end);
    // Compute composerTop synchronously so the composer renders already
    // positioned on its first frame, avoiding a flash to the document bottom
    // followed by DiffComposer's scrollIntoView jumping the page.
    composerTop = computeBlockBottom(activeBlockIdx);
  }

  function closeComposer(): void {
    openComposerKey = null;
    rangeSnapshot = null;
    activeBlockIdx = null;
  }

  function saveDraft(body: string): void {
    const range = rangeSnapshot;
    if (!range) return;
    diffStore.addDraftComment({
      path,
      line: range.endLine,
      side: range.side,
      ...(range.startLine !== range.endLine ? { startLine: range.startLine } : {}),
      commitSha: sha,
      body,
    });
    closeComposer();
  }

  let openAskKey = $state<string | null>(null);
  let askError = $state<string | null>(null);
  let askSubmitting = $state(false);

  function openAskForBlock(start: number, end: number): void {
    // Half-open [start, end) -> inclusive anchor endLine (end - 1); see
    // openComposerForBlock for why the raw exclusive end would double-match.
    rangeSnapshot = { startLine: start, endLine: end - 1, side: renderedSide };
    openAskKey = `${end}:${renderedSide}`;
    askError = null;
    activeBlockIdx = findBlockIdx(start, end);
    // Same synchronous positioning as openComposerForBlock.
    composerTop = computeBlockBottom(activeBlockIdx);
  }

  function closeAsk(): void {
    openAskKey = null;
    rangeSnapshot = null;
    askError = null;
    askSubmitting = false;
    activeBlockIdx = null;
  }

  async function submitAsk(question: string): Promise<void> {
    const range = rangeSnapshot;
    if (!range || askSubmitting) return;
    askSubmitting = true;
    askError = null;
    try {
      const body: Parameters<typeof aiStore.createThread>[0] = {
        path,
        anchor_side: range.side,
        anchor_line: range.endLine,
        commit_sha: sha,
        question,
      };
      if (range.startLine !== range.endLine) {
        body.hunk_start_line = range.startLine;
        body.hunk_end_line = range.endLine;
      }
      const result = await aiStore.createThread(body);
      if (result.ok) {
        closeAsk();
      } else {
        askError = result.error;
      }
    } finally {
      askSubmitting = false;
    }
  }

  const drafts = $derived(diffStore.getDraftCommentsForPath(path));
  const publishedForFile = $derived(
    detailStore.getReviewCommentsByFilePath().get(path) ?? [],
  );
  const aiThreadsForFile = $derived(aiStore.getThreadsForFile(path));
  // The store has no per-path accessor (only getThreads(), the full unfiltered
  // list for the active PR, and getThreadsAtAnchor()) — filter by path here.
  //
  // Note this deliberately positions threads by their RECORDED anchor
  // (t.path / t.start_line ?? t.line in cardsForRange below), bypassing the
  // store's placementFor/isPlaceable pair that the diff view places by. That
  // is correct for this surface and not an oversight: the doc pane loads
  // without an `at` revision, so no thread here ever carries a `resolved`
  // block, and placementFor would answer with the recorded anchor anyway.
  // Two surfaces therefore place threads out of one shared store by
  // different rules — if this view ever starts requesting resolutions, it
  // has to move onto placementFor/isPlaceable to stay consistent with the
  // diff view.
  const reviewThreadsForFile = $derived(
    reviewThreadsStore.getThreads().filter((t) => t.path === path),
  );

  const outdatedCount = $derived(
    publishedForFile.filter((c: { line: number }) => c.line <= 0).length,
  );

  type CardSpec =
    | { kind: "draft"; key: string; comment: (typeof drafts)[number] }
    | { kind: "published"; key: string; comment: (typeof publishedForFile)[number] }
    | { kind: "ai"; key: string; thread: (typeof aiThreadsForFile)[number] }
    | { kind: "review-thread"; key: string; thread: (typeof reviewThreadsForFile)[number] };

  // start..end is the block's half-open source-line range
  // [start, end) — matches blockRangeByIdx and blockOverlapsChanged.
  // Using inclusive end here would double-count anchors that fall on
  // the boundary between two adjacent blocks; that's the
  // anchorOverlapsBlock helper's job.
  function cardsForRange(start: number, end: number): CardSpec[] {
    const out: CardSpec[] = [];
    for (const c of drafts) {
      const cStart = c.startLine ?? c.line;
      if (c.side === renderedSide && anchorOverlapsBlock(start, end, cStart, c.line)) {
        out.push({ kind: "draft", key: `d:${c.id ?? `${c.line}:${c.side}`}`, comment: c });
      }
    }
    for (const c of publishedForFile) {
      if (c.line <= 0) continue;
      const cStart = (c as { startLine?: number }).startLine ?? c.line;
      if (c.side === renderedSide && anchorOverlapsBlock(start, end, cStart, c.line)) {
        out.push({ kind: "published", key: `p:${c.id}`, comment: c });
      }
    }
    for (const t of aiThreadsForFile) {
      const tStart = t.hunk_start_line ?? t.anchor_line;
      const tEnd = t.hunk_end_line ?? t.anchor_line;
      if (t.anchor_side === renderedSide && anchorOverlapsBlock(start, end, tStart, tEnd)) {
        out.push({ kind: "ai", key: `a:${t.id}`, thread: t });
      }
    }
    // Persisted review threads for this doc, matched to the block by line.
    // Not filtered by `hidden` — ReviewThreadCard renders the hidden stub
    // itself, matching how the diff view's getThreadsAtAnchor also doesn't
    // filter hidden threads.
    for (const t of reviewThreadsForFile) {
      const tStart = t.start_line ?? t.line;
      if (t.side === renderedSide && anchorOverlapsBlock(start, end, tStart, t.line)) {
        out.push({ kind: "review-thread", key: `rt:${t.id}`, thread: t });
      }
    }
    return out;
  }

  $effect(() => {
    void load(path, sha);
  });

  async function load(p: string, s: string): Promise<void> {
    if (!p || !s) return;
    const mySeq = ++fetchSeq;
    loading = true;
    error = null;
    raw = null;
    truncated = false;
    try {
      const url =
        `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` +
        `/pulls/${number}/blob` +
        `?path=${encodeURIComponent(p)}&sha=${encodeURIComponent(s)}`;
      const res = await fetch(url);
      if (mySeq !== fetchSeq) return;
      if (!res.ok) {
        error = `Fetch blob: ${res.status} ${res.statusText}`;
        return;
      }
      const data = (await res.json()) as { content: string; truncated: boolean };
      if (mySeq !== fetchSeq) return;
      truncated = data.truncated;
      raw = data.content;
    } catch (e) {
      if (mySeq !== fetchSeq) return;
      error = e instanceof Error ? e.message : String(e);
    } finally {
      if (mySeq === fetchSeq) loading = false;
    }
  }

  // Build the set of changed source lines (new side) from the hunks.
  const changedLines = $derived.by<Set<number>>(() => {
    const s = new Set<number>();
    for (const h of hunks ?? []) {
      for (let i = 0; i < h.new_count; i++) {
        s.add(h.new_start + i);
      }
    }
    return s;
  });

  // Render the markdown to one HTML blob, plus walk the lexer
  // separately to compute which TOP-LEVEL block indexes correspond
  // to changed source lines. We use index-aligned lookup later
  // because marked emits its parser output in the same order as the
  // tokens it lexed.
  interface RenderedDoc {
    html: string;
    changedIndexes: Set<number>;
    blockRangeByIdx: Map<number, [number, number]>;
  }

  const doc = $derived.by<RenderedDoc>(() => {
    if (raw === null) return { html: "", changedIndexes: new Set(), blockRangeByIdx: new Map() };

    const m = new Marked({ breaks: true, gfm: true });

    let tokens: Token[];
    try {
      tokens = m.lexer(raw);
    } catch {
      return { html: "", changedIndexes: new Set(), blockRangeByIdx: new Map() };
    }

    // Precompute each token's start line by walking the lexer output once.
    const startLineByTokenIdx = new Map<number, number>();
    let cursorLine = 1;
    for (let i = 0; i < tokens.length; i++) {
      startLineByTokenIdx.set(i, cursorLine);
      const rawText = (tokens[i] as { raw?: string }).raw ?? "";
      cursorLine += countNewlines(rawText);
    }

    // Mutable cell consulted by renderer overrides to know which source
    // line the block being rendered started on.
    let currentBlockStart = 1;

    // Per-document heading slug counter for stable, de-duplicated anchor ids.
    const slugCounts = new Map<string, number>();

    m.use({
      renderer: {
        paragraph({ tokens }: Tokens.Paragraph): string {
          return `<p>${wrapInlineTokens(tokens, currentBlockStart, renderedSide, (s) =>
            m.parseInline(s) as string,
          )}</p>\n`;
        },
        heading({ tokens, raw: rawText, depth }: Tokens.Heading): string {
          const headingText = rawText.replace(/^#+\s*/, "");
          const inner = wrapInlineTokens(
            tokens,
            currentBlockStart,
            renderedSide,
            (s) => m.parseInline(s) as string,
          );
          const badge = `<span class="rmd-line" title="Line ${currentBlockStart}">L${currentBlockStart}</span>`;
          const id = uniqueSlug(headingText, slugCounts);
          return `<h${depth} id="${id}">${inner}${badge}</h${depth}>\n`;
        },
        code({ text, lang }: Tokens.Code): string {
          if (lang === "mermaid") {
            // Emit a placeholder carrying the raw source; renderMermaidDiagrams()
            // lazy-loads mermaid after mount and replaces the source <pre> with
            // the rendered SVG. The source stays visible until then (and on error).
            return `<div class="rmd-mermaid"><pre class="rmd-mermaid__src">${escapeHtml(text)}</pre></div>\n`;
          }
          const langAttr = lang ? ` class="language-${lang}"` : "";
          return `<pre><code${langAttr}>${wrapCodeBlock(text, currentBlockStart, renderedSide)}</code></pre>\n`;
        },
        listitem(item: Tokens.ListItem): string {
          // Walk item.tokens rather than re-parsing item.raw as inline.
          // The old approach swallowed every block child — nested lists,
          // fenced code, blockquotes — into a single inline string, so
          // `- top\n  - nested` rendered as inline text with a literal
          // dash. Recursing through m.parser for non-text/paragraph
          // tokens lets marked re-enter our overrides and emit a real
          // nested <ul>/<ol>.
          //
          // Anchor lines on items within a list still share the list's
          // start line (currentBlockStart is set once per top-level
          // token). That's a known imprecision, separate from nested
          // rendering — fix it when per-item anchoring matters.
          const tokens = (item.tokens ?? []) as Token[];
          let out = "";
          for (const tok of tokens) {
            if (tok.type === "text") {
              const t = tok as Tokens.Text;
              out += wrapInlineTokens(
                (t.tokens ?? []) as Token[],
                currentBlockStart,
                renderedSide,
                (s) => m.parseInline(s) as string,
              );
            } else if (tok.type === "paragraph") {
              const p = tok as Tokens.Paragraph;
              out += `<p>${wrapInlineTokens(
                p.tokens,
                currentBlockStart,
                renderedSide,
                (s) => m.parseInline(s) as string,
              )}</p>`;
            } else {
              out += m.parser([tok]);
            }
          }
          return `<li>${out}</li>\n`;
        },
      },
    });

    // Parse one block at a time so currentBlockStart is set before
    // each renderer override fires. Track a separate render index
    // (skipping space tokens) so changedIndexes aligns with DOM
    // child positions, matching the post-mount $effect walker.
    let html = "";
    const changedIndexes = new Set<number>();
    const blockRangeByIdx = new Map<number, [number, number]>();
    let renderIdx = 0;
    for (let i = 0; i < tokens.length; i++) {
      currentBlockStart = startLineByTokenIdx.get(i) ?? 1;
      const tok = tokens[i]!;
      const rawText = (tok as { raw?: string }).raw ?? "";
      // Trailing blank lines belong to the separator, not the block. Excluding
      // them keeps a block's [start, end) range from abutting the next block,
      // which previously caused a boundary comment to match two blocks.
      const contentRaw = rawText.replace(/\n+$/, "");
      const endLine = currentBlockStart + countNewlines(contentRaw) + 1;
      if (tok.type !== "space") {
        if (blockOverlapsChanged(currentBlockStart, endLine, changedLines)) {
          changedIndexes.add(renderIdx);
        }
        blockRangeByIdx.set(renderIdx, [currentBlockStart, endLine]);
        renderIdx++;
      }
      html += m.parser([tok]);
    }
    return { html, changedIndexes, blockRangeByIdx };
  });

  function countNewlines(s: string): number {
    let n = 0;
    for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) n++;
    return n;
  }

  function blockOverlapsChanged(start: number, end: number, set: Set<number>): boolean {
    for (let i = start; i < Math.max(start + 1, end); i++) {
      if (set.has(i)) return true;
    }
    return false;
  }

  function sanitize(html: string): string {
    // DOMPurify allows any class attribute by default; the heading
    // injector emits <span class="rmd-line">, which sails through.
    // data-anchor-* are required for computeRangeFromSelection to work
    // after the HTML is mounted.
    return docPurify.sanitize(html, {
      ADD_ATTR: ["target", "rel", "title", "data-anchor-line", "data-anchor-side"],
    });
  }

  // After the HTML mounts, walk the body's direct children and mark
  // the ones whose source-line range overlapped a changed hunk. Also
  // mount inline thread cards (drafts, published comments, AI threads,
  // persisted review threads) anchored to each block's source-line range.
  //
  // The index alignment relies on the fact that marked's parser emits
  // top-level tokens in source order, so the Nth direct child of
  // the body corresponds to the Nth non-space top-level token we
  // counted while lexing.
  //
  // In gutter mode (commentLayout === "gutter" and not narrowMode), we skip
  // inline .rmd-thread-wrap injection and instead build GutterEntry[] that
  // is rendered by <CommentGutter> in the right column. Blocks with cards
  // receive .rmd-block--commented for a gutter-edge accent.
  const mountedInstances = new Set<ReturnType<typeof mount>>();

  $effect(() => {
    if (!bodyEl) return;
    // Touch all reactive deps so the effect re-runs when any changes.
    const _ = doc;
    const __ = drafts;
    const ___ = publishedForFile;
    const ____ = aiThreadsForFile;
    const _____ = commentLayout;
    const ______ = narrowMode;
    const _______ = reviewThreadsForFile;

    for (const inst of mountedInstances) unmount(inst);
    mountedInstances.clear();
    bodyEl.querySelectorAll(".rmd-thread-wrap").forEach((el) => el.remove());
    bodyEl.querySelectorAll(".rmd-line-actions").forEach((el) => el.remove());

    // Determine effective layout for this render pass.
    const useGutter = commentLayout === "gutter" && !narrowMode;

    const newGutterEntries: GutterEntry[] = [];

    // A card whose anchor spans a block boundary — or was persisted by the old
    // off-by-one write path (endLine == the next block's start) — can match
    // more than one block. Render each card only in the FIRST block it matches;
    // because blocks are walked in source order, that is its start block. This
    // keeps a card from appearing twice in the gutter/inline column and also
    // heals rows already stored with the boundary anchor.
    const seenCardKeys = new Set<string>();

    const children = Array.from(bodyEl.children) as HTMLElement[];
    for (let i = 0; i < children.length; i++) {
      const el = children[i]!;
      if (doc.changedIndexes.has(i)) {
        el.classList.add("rmd-changed");
      } else {
        el.classList.remove("rmd-changed");
      }

      const range = doc.blockRangeByIdx.get(i);
      if (!range) continue;

      // Per-block hover affordance — matches the diff view's
      // .line-actions pattern (blue +, brown ?, opacity 0 until
      // hover). Each block hosts its own absolutely-positioned
      // button group on its right edge.
      el.classList.add("rmd-block");
      const actions = document.createElement("div");
      actions.className = "rmd-line-actions";
      const blockStart = range[0];
      const blockEnd = range[1];
      const commentBtn = document.createElement("button");
      commentBtn.type = "button";
      commentBtn.className = "rmd-add-comment-btn";
      commentBtn.title = blockStart === blockEnd
        ? `Comment on line ${blockStart}`
        : `Comment on lines ${blockStart}–${blockEnd}`;
      commentBtn.innerHTML =
        '<svg width="10" height="10" viewBox="0 0 10 10" fill="none" ' +
        'stroke="currentColor" stroke-width="2">' +
        '<path d="M5 2V8M2 5H8" stroke-linecap="round" /></svg>';
      commentBtn.addEventListener("click", () => openComposerForBlock(blockStart, blockEnd));
      const askBtn = document.createElement("button");
      askBtn.type = "button";
      askBtn.className = "rmd-ask-ai-btn";
      askBtn.title = blockStart === blockEnd
        ? `Ask Claude about line ${blockStart}`
        : `Ask Claude about lines ${blockStart}–${blockEnd}`;
      askBtn.textContent = "?";
      askBtn.addEventListener("click", () => openAskForBlock(blockStart, blockEnd));
      actions.appendChild(commentBtn);
      actions.appendChild(askBtn);
      el.appendChild(actions);

      const cards = cardsForRange(blockStart, blockEnd).filter((c) => {
        if (seenCardKeys.has(c.key)) return false;
        seenCardKeys.add(c.key);
        return true;
      });

      if (useGutter) {
        // Gutter mode: mark blocks that have cards (colored by kind — blue for
        // review comments, amber for Ask-Claude threads) and build a GutterEntry.
        if (cards.length > 0) {
          const hasAsk = cards.some((c) => c.kind === "ai");
          const hasComment = cards.some((c) => c.kind !== "ai");
          const blockKey = `block:${blockStart}:${blockEnd}`;
          el.classList.add("rmd-block--commented");
          el.classList.toggle("rmd-block--commented-comment", hasComment);
          el.classList.toggle("rmd-block--commented-ask", hasAsk);
          // Cross-link the block with its gutter card: hovering either side
          // highlights the other (highlightedKey + the .rmd-block--linked
          // effect). Property assignment is idempotent across effect re-runs.
          el.dataset.blockKey = blockKey;
          el.onmouseenter = () => {
            highlightedKey = blockKey;
          };
          el.onmouseleave = () => {
            if (highlightedKey === blockKey) highlightedKey = null;
          };
          const top = computeBlockTop(i) ?? 0;
          newGutterEntries.push({
            kind: "cards",
            key: blockKey,
            desiredTop: top,
            cards: cards as unknown as GutterCardSpec[],
          });
        } else {
          // The hover highlight goes with the key: the highlight effect only
          // visits blocks that have one, and a card removed from under the
          // pointer, as by its Delete button, fires no mouseleave.
          el.classList.remove(
            "rmd-block--commented",
            "rmd-block--commented-comment",
            "rmd-block--commented-ask",
            "rmd-block--linked",
          );
          delete el.dataset.blockKey;
          el.onmouseenter = null;
          el.onmouseleave = null;
        }
      } else {
        // Inline mode: inject .rmd-thread-wrap after the block. The gutter
        // goes too, with no mouseleave, so drop the hover highlight as above.
        el.classList.remove(
          "rmd-block--commented",
          "rmd-block--commented-comment",
          "rmd-block--commented-ask",
          "rmd-block--linked",
        );
        delete el.dataset.blockKey;
        el.onmouseenter = null;
        el.onmouseleave = null;
        if (cards.length === 0) continue;

        const wrap = document.createElement("div");
        wrap.className = "rmd-thread-wrap";
        for (const spec of cards) {
          const host = document.createElement("div");
          host.className = "rmd-thread-host";
          wrap.appendChild(host);
          if (spec.kind === "ai") {
            const inst = mount(AIThreadCard, {
              target: host,
              props: { thread: spec.thread, repoOwner: owner, repoName: name },
            });
            mountedInstances.add(inst);
          } else if (spec.kind === "published") {
            const inst = mount(ReviewCommentCard, {
              target: host,
              props: {
                comment: spec.comment,
                repoOwner: owner,
                repoName: name,
                currentHeadSha: sha,
              },
            });
            mountedInstances.add(inst);
          } else if (spec.kind === "review-thread") {
            // variant="gutter" (margin:0) rather than the default "inline"
            // (margin-left:68px) — that indent is tuned for DiffFile's
            // line-number gutter column, which doesn't exist in this
            // rendered-doc view.
            const inst = mount(ReviewThreadCard, {
              target: host,
              props: { thread: spec.thread, variant: "gutter" },
            });
            mountedInstances.add(inst);
          } else {
            const inst = mount(PendingCommentCard, {
              target: host,
              props: {
                comment: spec.comment,
                currentHeadSha: sha,
                ondelete: () => diffStore.removeDraftComment(spec.comment.id),
              },
            });
            mountedInstances.add(inst);
          }
        }
        el.after(wrap);
      }
    }

    // In gutter mode, add the open composer as a gutter entry at the
    // active block's position, mirroring the inline overlay.
    if (useGutter) {
      if (openComposerKey && rangeSnapshot) {
        const top = computeBlockTop(activeBlockIdx) ?? 0;
        newGutterEntries.push({
          kind: "composer-diff",
          key: `composer:${openComposerKey}`,
          desiredTop: top,
          anchor: {
            line: rangeSnapshot.endLine,
            side: rangeSnapshot.side,
            startLine: rangeSnapshot.startLine,
          },
          onsave: saveDraft,
          oncancel: closeComposer,
        });
      } else if (openAskKey && rangeSnapshot) {
        const top = computeBlockTop(activeBlockIdx) ?? 0;
        newGutterEntries.push({
          kind: "composer-ask",
          key: `ask:${openAskKey}`,
          desiredTop: top,
          anchor: {
            line: rangeSnapshot.endLine,
            side: rangeSnapshot.side,
            startLine: rangeSnapshot.startLine,
          },
          error: askError,
          submitting: askSubmitting,
          onsubmit: (q: string) => void submitAsk(q),
          oncancel: closeAsk,
        });
      }
      gutterEntries = newGutterEntries;
    } else {
      gutterEntries = [];
    }

    // Cleanup on component teardown so the imperatively-mounted
    // cards don't keep their reactive effects alive after the
    // rendered view unmounts.
    return () => {
      for (const inst of mountedInstances) unmount(inst);
      mountedInstances.clear();
    };
  });

  // Line-level uncommitted highlight: mark each source-line anchor span whose
  // line is uncommitted (added/modified vs HEAD). Re-runs after (re)render
  // (touch `doc`) and when the set changes. Independent of the block-level
  // .rmd-changed (hunks) path above — that marks whole blocks from diff
  // hunks; this marks individual .rmd-anchor spans from uncommittedLines.
  $effect(() => {
    if (!bodyEl) return;
    const _ = doc; // re-run after the {@html} render replaces the spans
    const lines = uncommittedLines;
    const spans = bodyEl.querySelectorAll<HTMLElement>(".rmd-anchor[data-anchor-line]");
    for (const span of spans) {
      const n = Number(span.dataset.anchorLine);
      if (lines && lines.has(n)) span.classList.add("rmd-uncommitted");
      else span.classList.remove("rmd-uncommitted");
    }
  });

  // Re-runs whenever activeBlockIdx changes or the DOM layout changes
  // (e.g., after the card-injection $effect inserts .rmd-thread-wrap
  // nodes that shift block offsets). The open-composer functions above
  // already call computeBlockBottom synchronously on open, so this
  // effect is a correctness fallback — it keeps composerTop accurate
  // after any post-open DOM mutations rather than the primary
  // positioning source.
  $effect(() => {
    const idx = activeBlockIdx;
    composerTop = computeBlockBottom(idx);
  });

  // Narrow-mode detection via ResizeObserver. Below 720px the view is
  // too narrow to show a right gutter column, so we fall back to inline.
  // Guard for environments (jsdom) where ResizeObserver is unavailable.
  $effect(() => {
    if (!viewEl || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        narrowMode = entry.contentRect.width < 720;
      }
    });
    ro.observe(viewEl);
    return () => ro.disconnect();
  });
</script>

<div
  class="rmd-view"
  class:rmd-view--gutter={commentLayout === "gutter" && !narrowMode}
  style="--rmd-gutter-width: {gutterWidth}px"
  bind:this={viewEl}
>
  {#if loading && raw === null}
    <div class="rmd-state">Loading…</div>
  {:else if error}
    <div class="rmd-state rmd-state--error">{error}</div>
  {:else if truncated}
    <div class="rmd-state rmd-state--error">File too large to render inline.</div>
  {:else if raw !== null}
    {#if outdatedCount > 0}
      <div class="outdated-banner" title="These comments don't resolve in the current rendered view.">
        {outdatedCount} outdated review comment{outdatedCount === 1 ? "" : "s"} on this file
      </div>
    {/if}
    <div class="rmd-body markdown-body" bind:this={bodyEl}>
      {@html sanitize(doc.html)}
    </div>
  {/if}

  {#if commentLayout === "inline" || narrowMode}
    {#if openComposerKey && rangeSnapshot}
      <div
        class="rmd-composer-wrap"
        class:rmd-composer-wrap--positioned={composerTop !== null}
        style={composerTop !== null ? `top: ${composerTop}px` : undefined}
        data-rmd-block-idx={activeBlockIdx !== null ? String(activeBlockIdx) : undefined}
      >
        <DiffComposer
          anchor={{ line: rangeSnapshot.endLine, side: rangeSnapshot.side, startLine: rangeSnapshot.startLine }}
          onsave={saveDraft}
          oncancel={closeComposer}
        />
      </div>
    {/if}

    {#if openAskKey && rangeSnapshot}
      <div
        class="rmd-composer-wrap"
        class:rmd-composer-wrap--positioned={composerTop !== null}
        style={composerTop !== null ? `top: ${composerTop}px` : undefined}
        data-rmd-block-idx={activeBlockIdx !== null ? String(activeBlockIdx) : undefined}
      >
        <AIAskComposer
          anchor={{ line: rangeSnapshot.endLine, side: rangeSnapshot.side, startLine: rangeSnapshot.startLine }}
          error={askError}
          submitting={askSubmitting}
          onsubmit={(q) => void submitAsk(q)}
          oncancel={closeAsk}
        />
      </div>
    {/if}
  {/if}

  {#if commentLayout === "gutter" && !narrowMode}
    <div class="rmd-gutter-col">
      <div
        class="rmd-gutter-resize"
        class:rmd-gutter-resize--active={resizing}
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize comment gutter"
        title="Drag to resize the comment gutter"
        onpointerdown={startResize}
        onpointermove={moveResize}
        onpointerup={endResize}
      ></div>
      <CommentGutter
        entries={gutterEntries}
        repoOwner={owner}
        repoName={name}
        currentHeadSha={sha}
        {highlightedKey}
        onhighlight={(k) => (highlightedKey = k)}
        onactivate={scrollToBlock}
        ondelete={(id) => diffStore.removeDraftComment(id)}
      />
    </div>
  {/if}
</div>

<style>
  .rmd-view {
    position: relative;
    padding: 16px 24px;
    background: var(--diff-bg);
  }

  /* Gutter layout: content + right gutter side by side. */
  .rmd-view--gutter {
    display: grid;
    grid-template-columns: 1fr var(--rmd-gutter-width, 280px);
    grid-template-rows: auto;
    column-gap: 16px;
    align-items: start;
  }

  .rmd-state {
    padding: 10px;
    color: var(--text-muted);
    font-size: 12px;
    font-style: italic;
  }
  .rmd-state--error {
    color: var(--accent-red);
  }

  /* GitHub-style markdown typography. The body is one continuous
     block — no per-block wrappers — so adjacent paragraphs' margins
     collapse naturally and the rhythm matches every other markdown
     renderer the reviewer is used to. */
  .rmd-body {
    font-size: 14px;
    line-height: 1.5;
    color: var(--text-primary);
    max-width: 80ch;
  }

  /* First-child top margin is removed so the rendered content
     starts flush with the top of the view rather than gaining the
     first heading/paragraph's full margin-top of empty space. */
  .rmd-body :global(> :first-child) {
    margin-top: 0;
  }

  .rmd-body :global(h1) {
    margin: 24px 0 16px;
    padding-bottom: 0.3em;
    font-size: 1.75em;
    font-weight: 600;
    line-height: 1.25;
    border-bottom: 1px solid var(--border-muted);
  }
  .rmd-body :global(h2) {
    margin: 24px 0 16px;
    padding-bottom: 0.3em;
    font-size: 1.4em;
    font-weight: 600;
    line-height: 1.25;
    border-bottom: 1px solid var(--border-muted);
  }
  .rmd-body :global(h3) {
    margin: 24px 0 16px;
    font-size: 1.2em;
    font-weight: 600;
    line-height: 1.25;
  }
  .rmd-body :global(h4) {
    margin: 24px 0 16px;
    font-size: 1em;
    font-weight: 600;
    line-height: 1.25;
  }
  .rmd-body :global(h5) {
    margin: 24px 0 16px;
    font-size: 0.9em;
    font-weight: 600;
    line-height: 1.25;
  }
  .rmd-body :global(h6) {
    margin: 24px 0 16px;
    font-size: 0.85em;
    font-weight: 600;
    line-height: 1.25;
    color: var(--text-muted);
  }

  .rmd-body :global(p) {
    margin: 0 0 16px;
  }
  .rmd-body :global(ul),
  .rmd-body :global(ol) {
    margin: 0 0 16px;
    padding-left: 2em;
  }
  .rmd-body :global(li + li) {
    margin-top: 4px;
  }
  .rmd-body :global(li > ul),
  .rmd-body :global(li > ol) {
    margin: 4px 0 0;
  }

  .rmd-body :global(blockquote) {
    margin: 0 0 16px;
    padding: 0 1em;
    color: var(--text-muted);
    border-left: 0.25em solid var(--border-muted);
  }

  .rmd-body :global(pre) {
    margin: 0 0 16px;
    padding: 12px 14px;
    background: var(--bg-inset);
    border-radius: var(--radius-md);
    line-height: 1.45;
    overflow-x: auto;
  }
  .rmd-body :global(code) {
    font-family: var(--font-mono);
    font-size: 0.85em;
    background: var(--bg-inset);
    padding: 0.15em 0.4em;
    border-radius: var(--radius-sm);
  }
  .rmd-body :global(pre code) {
    background: transparent;
    padding: 0;
    border-radius: 0;
    font-size: inherit;
  }

  .rmd-body :global(table) {
    margin: 0 0 16px;
    border-collapse: collapse;
  }
  .rmd-body :global(th),
  .rmd-body :global(td) {
    padding: 6px 12px;
    border: 1px solid var(--border-muted);
  }
  .rmd-body :global(th) {
    background: var(--bg-inset);
    font-weight: 600;
  }

  .rmd-body :global(hr) {
    margin: 24px 0;
    border: 0;
    border-top: 1px solid var(--border-muted);
  }

  .rmd-body :global(a) {
    color: var(--accent-blue);
    text-decoration: none;
  }
  .rmd-body :global(a:hover) {
    text-decoration: underline;
  }

  /* L<n> badge appended inside each heading. Small, faint,
     right-aligned so it doesn't compete with the heading text but
     is locatable when the reviewer wants to jump back to the diff. */
  .rmd-body :global(.rmd-line) {
    margin-left: 12px;
    font-family: var(--font-mono);
    font-size: 0.55em;
    font-weight: 500;
    color: var(--text-muted);
    vertical-align: middle;
    letter-spacing: 0.04em;
    user-select: none;
  }

  /* Changed-block accent — applied to direct children of .rmd-body
     by the post-mount $effect. Uses :global() because the class is
     added imperatively after Svelte's render, so it isn't visible
     to the scoping pass. A calm green bar on the left edge plus a
     faint tint, matching the diff's add-line color family. */
  .rmd-body :global(.rmd-changed) {
    border-left: 3px solid color-mix(in srgb, var(--diff-add-text) 60%, transparent);
    padding-left: 10px;
    margin-left: -13px;            /* re-flow back to original x so prose alignment stays consistent */
    background: color-mix(in srgb, var(--diff-add-bg) 30%, transparent);
  }
  /* When the changed block is itself a heading, the heading's own
     bottom border (for h1/h2) overlaps awkwardly with the accent.
     Trim a touch of room so they read as separate signals. */
  .rmd-body :global(h1.rmd-changed),
  .rmd-body :global(h2.rmd-changed) {
    padding-bottom: 0.4em;
  }
  /* The base .rmd-changed rule's padding-left:10px would override
     the list's own 2em (where outside markers hang), crushing
     bullets up against the accent bar. Layer the accent's gutter on
     top of the list's existing padding instead so markers keep
     their column. The base margin-left:-13px is already correct
     because lists otherwise have margin-left:0. */
  .rmd-body :global(ul.rmd-changed),
  .rmd-body :global(ol.rmd-changed) {
    padding-left: calc(2em + 10px);
  }

  /* Gutter-mode block marker: a faint left bar + comment glyph hint.
     Applied imperatively in gutter mode when a block has cards. */
  .rmd-body :global(.rmd-block--commented) {
    border-left: 3px solid color-mix(in srgb, var(--accent-blue) 50%, transparent);
    padding-left: 10px;
    margin-left: -13px;
  }
  /* Marker color by card kind: blue for review comments, amber for Ask-Claude. */
  .rmd-body :global(.rmd-block--commented-comment) {
    border-left-color: color-mix(in srgb, var(--accent-blue) 50%, transparent);
  }
  .rmd-body :global(.rmd-block--commented-ask) {
    border-left-color: color-mix(in srgb, var(--accent-amber) 60%, transparent);
  }
  /* A block carrying both kinds gets a split blue (top) → amber (bottom) bar. */
  .rmd-body :global(.rmd-block--commented-comment.rmd-block--commented-ask) {
    border-left-color: transparent;
    border-image: linear-gradient(
        to bottom,
        color-mix(in srgb, var(--accent-blue) 50%, transparent),
        color-mix(in srgb, var(--accent-blue) 50%, transparent) 50%,
        color-mix(in srgb, var(--accent-amber) 60%, transparent) 50%,
        color-mix(in srgb, var(--accent-amber) 60%, transparent)
      )
      1;
  }
  /* Cross-link highlight: the block whose gutter card is hovered (or vice
     versa) gets a faint neutral tint so the pair reads as connected. */
  .rmd-body :global(.rmd-block--linked) {
    background: color-mix(in srgb, var(--text-muted) 12%, transparent);
    border-radius: 0 3px 3px 0;
  }

  /* Uncommitted-line highlight — applied imperatively (per-anchor-span, not
     per-block) by the dedicated $effect above. THE one-spot visual-treatment
     swap point: replace the background/border-radius below with e.g.
     text-decoration:underline or a border-left to change the look — no
     logic/test change needed. Distinct from .rmd-changed's green (that's the
     block-level diff-hunk marker); green is reused here since both signal
     "added/modified" content, just at different granularity. */
  .rmd-body :global(.rmd-uncommitted) {
    background: color-mix(in srgb, var(--accent-green) 16%, transparent);
    border-radius: 2px;
  }

  /* Mermaid diagrams: the rendered SVG replaces the source <pre> after mount. */
  .rmd-body :global(.rmd-mermaid) {
    margin: 12px 0;
    text-align: center;
  }
  .rmd-body :global(.rmd-mermaid__svg svg) {
    max-width: 100%;
    height: auto;
  }
  /* On a render/parse error the source <pre> stays visible, flagged in red. */
  .rmd-body :global(.rmd-mermaid--error .rmd-mermaid__src) {
    border-left: 3px solid var(--accent-red);
    padding-left: 10px;
  }

  .outdated-banner {
    padding: 6px 14px;
    font-size: 11px;
    color: var(--accent-amber);
    background: color-mix(in srgb, var(--accent-amber) 8%, var(--bg-inset));
    border-bottom: 1px solid color-mix(in srgb, var(--accent-amber) 30%, var(--diff-border));
    cursor: help;
    /* Span both columns in gutter grid mode so the banner sits above the
       full-width row rather than becoming a stray first-column item that
       displaces .rmd-body to col 2 and .rmd-gutter-col onto a new row.
       grid-column is ignored in non-grid (inline) mode. */
    grid-column: 1 / -1;
  }

  /* Per-block hover affordance, mirroring DiffFile.svelte's
     .line-actions / .add-comment-btn / .ask-ai-btn pattern so the
     rendered view's comment + Ask buttons look and behave the same
     as the diff view's per-line buttons. */
  .rmd-body :global(.rmd-block) {
    position: relative;
  }
  .rmd-body :global(.rmd-line-actions) {
    position: absolute;
    top: 4px;
    right: -52px;
    display: inline-flex;
    gap: 4px;
    opacity: 0;
    transition: opacity 0.1s;
    z-index: 1;
  }
  .rmd-body :global(.rmd-block:hover .rmd-line-actions),
  .rmd-body :global(.rmd-line-actions:focus-within) {
    opacity: 1;
  }
  .rmd-body :global(.rmd-add-comment-btn),
  .rmd-body :global(.rmd-ask-ai-btn) {
    width: 20px;
    height: 20px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: none;
    border-radius: 3px;
    color: #fff;
    cursor: pointer;
    font-size: 12px;
    font-weight: 700;
    line-height: 1;
    padding: 0;
  }
  .rmd-body :global(.rmd-add-comment-btn) {
    background: var(--accent-blue);
  }
  .rmd-body :global(.rmd-ask-ai-btn) {
    background: var(--accent-claude);
  }
  .rmd-body :global(.rmd-add-comment-btn:hover),
  .rmd-body :global(.rmd-ask-ai-btn:hover) {
    filter: brightness(1.1);
  }

  .rmd-composer-wrap {
    position: relative;
    margin-top: 12px;
  }
  /* When we have a computed block offset, switch to absolute positioning
     so the composer appears at the active block's bottom edge rather than
     at the document's bottom. The z-index keeps it above thread cards.
     margin-top is cleared because the top property drives placement. */
  .rmd-composer-wrap--positioned {
    position: absolute;
    left: 24px;
    right: 24px;
    margin-top: 0;
    z-index: 10;
  }

  /* Right gutter column for gutter layout mode. Positioned relative
     to .rmd-view so the CommentGutter can use absolute placement. */
  .rmd-gutter-col {
    position: relative;
    min-height: 100%;
    align-self: stretch;
  }

  /* Draggable divider on the gutter's left edge. Sits in the column-gap and
     gives the gutter a visible boundary; drag horizontally to resize. */
  .rmd-gutter-resize {
    position: absolute;
    top: 0;
    bottom: 0;
    left: -16px;
    width: 16px;
    cursor: col-resize;
    z-index: 2;
    touch-action: none;
    /* A 2px line centered in the 16px hit area. */
    background: linear-gradient(
      to right,
      transparent 7px,
      var(--diff-border) 7px,
      var(--diff-border) 9px,
      transparent 9px
    );
  }
  .rmd-gutter-resize:hover,
  .rmd-gutter-resize--active {
    background: linear-gradient(
      to right,
      transparent 7px,
      var(--text-muted) 7px,
      var(--text-muted) 9px,
      transparent 9px
    );
  }
</style>
