import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, fireEvent, waitFor } from "@testing-library/svelte";
import RenderedMarkdownView from "./RenderedMarkdownView.svelte";
import { STORES_KEY } from "../../context.js";
import { createDraftChatStore } from "../../stores/draftChat.svelte.js";
import { createDiffStore } from "../../stores/diff.svelte.js";
import { createAIStore } from "../../stores/ai.svelte.js";
import { createDetailStore } from "../../stores/detail.svelte.js";
import type { MiddlemanClient } from "../../types.js";
import type { AIThread, AIQuestion } from "../../stores/ai.svelte.js";
import type { ReviewThread } from "../../stores/reviewThreads.svelte.js";
import mermaid from "mermaid";

// Mermaid is heavy and needs real layout; mock it so the unit test exercises
// the detect -> render -> inject flow without loading the library.
vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    parse: vi.fn(async () => true),
    render: vi.fn(async () => ({ svg: '<svg data-testid="mermaid-svg"></svg>', bindFunctions: undefined })),
  },
}));

function stubClient(): MiddlemanClient {
  return {
    GET: vi.fn(async () => ({ data: undefined, error: undefined })),
    POST: vi.fn(async () => ({ data: undefined, error: undefined })),
    DELETE: vi.fn(async () => ({ data: undefined, error: undefined })),
  } as unknown as MiddlemanClient;
}

// Two-paragraph markdown; first para spans line 1, second spans line 2.
const SAMPLE_MD = "Line one.\nLine two.\n";

beforeEach(() => {
  globalThis.fetch = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      content: SAMPLE_MD,
      truncated: false,
    }),
  }) as unknown as Response);

  // jsdom does not implement scrollIntoView; stub it so that composer
  // components that call textarea.scrollIntoView() in a $effect don't throw.
  Element.prototype.scrollIntoView = vi.fn();

  // Reset localStorage so draft state from one test does not leak
  // into the next via the diff store's localStorage-backed draft map.
  localStorage.clear();
});

// Minimal reviewThreads stub — RenderedMarkdownView only calls getThreads()
// (there is no per-file accessor on the real store); ReviewThreadCard's
// mutators are stubbed too since a mounted card wires them to its buttons
// even when no test here clicks them.
function makeReviewThreadsStub(initial: ReviewThread[] = []) {
  return {
    getThreads: (): ReviewThread[] => initial,
    resolve: vi.fn(async () => true),
    unresolve: vi.fn(async () => true),
    hide: vi.fn(async () => true),
    unhide: vi.fn(async () => true),
    addComment: vi.fn(async () => true),
    apply: vi.fn(async () => true),
    deleteThread: vi.fn(async () => true),
    ask: vi.fn(async () => true),
    discuss: vi.fn(async () => true),
  };
}

function makeWorktreeSessionStub() {
  return { hasRunningTurn: (): boolean => false };
}

// Builds a ReviewThreadResponse-shaped fixture; callers override id/path/
// line/side plus whatever else the scenario needs.
function makeReviewThread(
  over: Partial<ReviewThread> & Pick<ReviewThread, "id" | "path" | "line" | "side">,
): ReviewThread {
  return {
    commit_sha: "abc0000000000000000000000000000000000000",
    status: "open",
    hidden: false,
    created_at: "",
    updated_at: "",
    writes_allowed: false,
    comments: [],
    ...over,
  };
}

function makeStores(opts: { reviewThreads?: ReviewThread[] } = {}) {
  const diff = createDiffStore({ client: stubClient() });
  const ai = createAIStore();
  const detail = createDetailStore({ client: null as unknown as MiddlemanClient });
  const reviewThreads = makeReviewThreadsStub(opts.reviewThreads ?? []);
  const worktreeSession = makeWorktreeSessionStub();
  const draftChat = createDraftChatStore();
  return { diff, ai, detail, reviewThreads, worktreeSession, draftChat };
}

function renderViewWithStores(
  stores: ReturnType<typeof makeStores>,
  commentLayout?: "inline" | "gutter",
  extra: Record<string, unknown> = {},
) {
  return render(RenderedMarkdownView, {
    props: {
      owner: "local",
      name: "demo",
      number: 1,
      path: "doc.md",
      sha: "abc",
      hunks: [],
      ...(commentLayout ? { commentLayout } : {}),
      ...extra,
    },
    context: new Map([[STORES_KEY, stores]]),
  });
}

function renderView() {
  return renderViewWithStores(makeStores());
}

function renderViewGutter(stores: ReturnType<typeof makeStores>) {
  return renderViewWithStores(stores, "gutter");
}

// Flush all pending microtasks and one macrotask tick so that
// $effects and async fetch both settle.
async function settle() {
  await new Promise((r) => setTimeout(r, 0));
}

describe("RenderedMarkdownView", () => {
  it("renders per-line anchor spans in the body", async () => {
    const { container } = renderView();
    await settle();
    const anchors = container.querySelectorAll(".rmd-anchor");
    expect(anchors.length).toBeGreaterThanOrEqual(2);
    expect(anchors[0]?.getAttribute("data-anchor-line")).toBe("1");
    expect(anchors[1]?.getAttribute("data-anchor-line")).toBe("2");
  });

  it("composer wrap carries a data-rmd-block-idx attribute matching the clicked block", async () => {
    const { container } = renderView();
    // Wait for fetch + DOM effects to settle.
    await settle();

    // The $effect adds .rmd-add-comment-btn imperatively to each block.
    const buttons = container.querySelectorAll(".rmd-add-comment-btn");
    expect(buttons.length).toBeGreaterThanOrEqual(1);

    const firstBtn = buttons[0] as HTMLElement;
    await fireEvent.click(firstBtn);

    // The composer wrap should now be in the DOM.
    const wrap = container.querySelector(".rmd-composer-wrap");
    expect(wrap).toBeTruthy();

    // It must carry a data-rmd-block-idx that ties it to block 0
    // (the first non-space top-level token, i.e. the first paragraph).
    expect(wrap?.getAttribute("data-rmd-block-idx")).toBe("0");
  });

  it("Ask-Claude composer wrap carries a data-rmd-block-idx attribute matching the clicked block", async () => {
    const { container } = renderView();
    await settle();

    const buttons = container.querySelectorAll(".rmd-ask-ai-btn");
    expect(buttons.length).toBeGreaterThanOrEqual(1);

    const firstBtn = buttons[0] as HTMLElement;
    await fireEvent.click(firstBtn);

    const wrap = container.querySelector(".rmd-composer-wrap");
    expect(wrap).toBeTruthy();
    expect(wrap?.getAttribute("data-rmd-block-idx")).toBe("0");
  });

  // Step 1: (B) — draft card injection after mount
  //
  // After the component mounts and renders, we add a draft comment via the
  // same diffStore the component holds. The card-injection $effect depends on
  // `drafts` ($derived from getDraftCommentsForPath). If the effect correctly
  // re-runs on a post-mount store mutation, a .rmd-thread-wrap element should
  // appear inline under the block that owns the anchor line.
  //
  // FAIL result → (B) is a real reactivity/injection bug.
  // PASS result → (B) is a visibility artifact of (A) (scroll to bottom hides
  //               the inline card that was correctly injected up-page).
  it("(B) draft card appears inline after addDraftComment on a mounted view", async () => {
    const stores = makeStores();
    // setActivePR so draftKey() uses the same owner/name/number
    // the component was given, ensuring addDraftComment writes to
    // the key getDraftCommentsForPath reads.
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewWithStores(stores);
    await settle();

    // Sanity: the body rendered with block elements.
    const body = container.querySelector(".rmd-body");
    expect(body).toBeTruthy();

    // No draft cards yet.
    expect(container.querySelector(".rmd-thread-wrap")).toBeNull();

    // Add a draft for line 1, side RIGHT (first paragraph's source line).
    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "test draft",
    });

    // Flush reactive effects.
    await settle();

    // The card-injection $effect should have re-run and injected a
    // .rmd-thread-wrap containing a .rmd-thread-host for the draft.
    const wrap = container.querySelector(".rmd-thread-wrap");
    expect(wrap).toBeTruthy();
    const host = container.querySelector(".rmd-thread-host");
    expect(host).toBeTruthy();
  });

  // Step 1: (B) — AI thread card injection after mount
  //
  // Same structure as the draft test above, but for AI threads.
  // createThread makes a real fetch POST; we mock it to return a
  // minimal AiThreadResponse so the store updates threads[].
  it("(B) AI thread card appears inline after createThread on a mounted view", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    // Override fetch to serve the blob first, then the thread creation.
    // The blob fetch fires on mount; the thread POST fires later.
    let blobFetched = false;
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = typeof input === "string" ? input : (input as Request).url ?? "";
      if (!blobFetched && url.includes("/blob")) {
        blobFetched = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({ content: SAMPLE_MD, truncated: false }),
        } as Response;
      }
      // Thread creation POST.
      const thread: AIThread = {
        id: 42,
        mr_id: 1,
        path: "doc.md",
        anchor_line: 1,
        anchor_side: "RIGHT",
        commit_sha: "abc",
        status: "open",
        created_at: new Date().toISOString(),
      };
      const question: AIQuestion = {
        id: 1,
        thread_id: 42,
        question: "what?",
        answer: "",
        citations_json: "[]",
        status: "queued",
        created_at: new Date().toISOString(),
      };
      return {
        ok: true,
        status: 200,
        json: async () => ({ thread, question }),
      } as Response;
    });

    const { container } = renderViewWithStores(stores);
    await settle();

    expect(container.querySelector(".rmd-thread-wrap")).toBeNull();

    // createThread writes to threads[] inside the AI store.
    const result = await stores.ai.createThread({
      path: "doc.md",
      anchor_side: "RIGHT",
      anchor_line: 1,
      commit_sha: "abc",
      question: "what?",
    });
    expect(result.ok).toBe(true);

    await settle();

    const wrap = container.querySelector(".rmd-thread-wrap");
    expect(wrap).toBeTruthy();
    const host = container.querySelector(".rmd-thread-host");
    expect(host).toBeTruthy();
  });

  // Step 2: (A) — composerTop is set synchronously when the composer opens
  //
  // When openComposerForBlock fires (via clicking the add-comment button),
  // composerTop must be computed immediately so the composer's first render
  // uses the positioned layout. In jsdom, offsetTop/offsetHeight return 0,
  // so composerTop lands at 0 (a number, not null). The important assertion
  // is that the wrap has the --positioned class on FIRST render, not after a
  // delayed effect.
  it("(A) composer wrap gets --positioned class on first render (no flash to bottom)", async () => {
    const { container } = renderView();
    await settle();

    const buttons = container.querySelectorAll(".rmd-add-comment-btn");
    expect(buttons.length).toBeGreaterThanOrEqual(1);

    await fireEvent.click(buttons[0] as HTMLElement);

    // Check immediately after click, before any additional async flushes.
    // If composerTop is computed synchronously in openComposerForBlock,
    // the wrap already has --positioned on its first render.
    const wrap = container.querySelector(".rmd-composer-wrap");
    expect(wrap).toBeTruthy();
    expect(wrap?.classList.contains("rmd-composer-wrap--positioned")).toBe(true);
  });

  it("(A) Ask-Claude composer wrap gets --positioned class on first render", async () => {
    const { container } = renderView();
    await settle();

    const buttons = container.querySelectorAll(".rmd-ask-ai-btn");
    expect(buttons.length).toBeGreaterThanOrEqual(1);

    await fireEvent.click(buttons[0] as HTMLElement);

    const wrap = container.querySelector(".rmd-composer-wrap");
    expect(wrap).toBeTruthy();
    expect(wrap?.classList.contains("rmd-composer-wrap--positioned")).toBe(true);
  });

  // Block range boundary tests: a comment anchored to a block at a boundary
  // must render exactly one inline card, not two.
  //
  // Root cause (pre-fix): marked v17 includes a token's trailing blank line(s)
  // in token.raw. The block endLine was computed as
  //   currentBlockStart + countNewlines(rawText)
  // so a heading "# Hello\n\n" got endLine=3 — its half-open range [1,3) abutted
  // the paragraph's [3,4), and a comment saved via the heading's + button
  // (which uses endLine=3 as anchor) matched BOTH blocks through
  // anchorOverlapsBlock's >= boundary, injecting two .rmd-thread-wrap elements.
  //
  // The fix strips trailing blank lines from rawText before computing endLine,
  // so the heading ends at 2 (not 3) and its range no longer abuts the next block.

  it("a comment on a heading renders exactly one inline card (no boundary double-injection)", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    // doc: "# Hello\n\nsome text here\n" → heading on line 1, paragraph on line 3.
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Hello\n\nsome text here\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(0);

    // Click the + button on the heading block (index 0) to open the composer.
    const addBtns = container.querySelectorAll(".rmd-add-comment-btn");
    expect(addBtns.length).toBeGreaterThanOrEqual(1);
    await fireEvent.click(addBtns[0] as HTMLElement);
    await settle();

    // Type something into the composer's textarea.
    const textarea = container.querySelector<HTMLTextAreaElement>(".composer__textarea");
    expect(textarea).toBeTruthy();
    await fireEvent.input(textarea!, { target: { value: "heading comment" } });
    await settle();

    // Click "Save draft" to call saveDraft, which uses the block's endLine as anchor.
    const saveBtn = container.querySelector<HTMLButtonElement>(".composer__btn--primary");
    expect(saveBtn).toBeTruthy();
    await fireEvent.click(saveBtn!);
    await settle();

    // The draft is now in the store; the card-injection $effect re-runs.
    // With the boundary double-injection bug, the heading's endLine is inflated
    // to include the trailing blank line separator, making the saved anchor
    // match BOTH the heading block and the paragraph — rendering 2 cards.
    // After the fix the heading's endLine is trimmed, so only 1 card appears.
    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(1);
  });

  it("a comment on the paragraph renders exactly one inline card", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Hello\n\nsome text here\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(0);

    // Comment anchored to line 3 (the paragraph's own source line).
    stores.diff.addDraftComment({
      path: "doc.md",
      line: 3,
      side: "RIGHT",
      commitSha: "abc",
      body: "para comment",
    });
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(1);
  });

  it("a comment on a single-line doc renders exactly one inline card", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "only line\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(0);

    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "single line comment",
    });
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(1);
  });

  it("a comment on the last block (no trailing newline) renders exactly one inline card", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    // No trailing newline on the last block.
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "first para\n\nlast para", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(0);

    // Comment on line 3 (start of the last paragraph, no trailing newline).
    stores.diff.addDraftComment({
      path: "doc.md",
      line: 3,
      side: "RIGHT",
      commitSha: "abc",
      body: "last block comment",
    });
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(1);
  });

  it("adjacent blocks (no blank line between) render exactly one inline card", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    // A heading immediately followed by a paragraph with NO blank line between
    // them parses as two adjacent block tokens (heading on line 1, paragraph on
    // line 2). The boundary range math must give them non-overlapping half-open
    // ranges so a comment on the heading matches only the heading, not the
    // adjacent paragraph. This is the "adjacent blocks" shape the spec called
    // out; the trailing-blank tests above don't exercise zero-gap adjacency.
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Heading\nadjacent paragraph\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(0);

    // Anchored to line 1 (the heading); must not also match the paragraph on line 2.
    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "adjacent heading comment",
    });
    await settle();

    expect(container.querySelectorAll(".rmd-thread-wrap").length).toBe(1);
  });

  // Gutter mode tests (commentLayout="gutter")
  //
  // In gutter mode the card-injection $effect must NOT inject inline
  // .rmd-thread-wrap elements. Instead a CommentGutter (.comment-gutter)
  // column is rendered, and cards appear inside it as [data-gutter-key]
  // entries. The inline path is exercised by all tests above; these tests
  // exercise only the gutter branch.

  it("(gutter) draft renders inside .comment-gutter — not as inline .rmd-thread-wrap", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewGutter(stores);
    await settle();

    // Add a draft so a card exists.
    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "gutter draft",
    });
    await settle();

    // Must NOT inject an inline thread-wrap.
    expect(container.querySelector(".rmd-thread-wrap")).toBeNull();

    // The gutter container must be present.
    const gutter = container.querySelector(".comment-gutter");
    expect(gutter).toBeTruthy();

    // The gutter must contain at least one entry.
    expect(gutter!.querySelector("[data-gutter-key]")).toBeTruthy();
  });

  // Boundary regression. A comment created on a block that ABUTS the next one
  // (no blank-line separator — e.g. a heading directly followed by a
  // paragraph) must be stored anchored to the block's own last line and render
  // exactly once. The pre-fix write path stored the block's exclusive half-open
  // end (== the next block's start line), so cardsForRange matched the comment
  // against both abutting blocks and rendered it twice, once under each.
  it("(gutter) clicking + on an abutting block stores its last line and renders one card", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      // Heading (line 1) directly followed by a paragraph (line 2), no blank
      // line between them, so the two blocks abut at the boundary line.
      json: async () => ({ content: "# Heading\nadjacent paragraph\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewGutter(stores);
    await settle();

    // Click + on the heading block, type, and save a draft.
    const addBtns = container.querySelectorAll(".rmd-add-comment-btn");
    expect(addBtns.length).toBeGreaterThanOrEqual(1);
    await fireEvent.click(addBtns[0] as HTMLElement);
    await settle();
    const textarea = container.querySelector<HTMLTextAreaElement>(".composer__textarea");
    expect(textarea).toBeTruthy();
    await fireEvent.input(textarea!, { target: { value: "boundary probe" } });
    await settle();
    const saveBtn = container.querySelector<HTMLButtonElement>(".composer__btn--primary");
    expect(saveBtn).toBeTruthy();
    await fireEvent.click(saveBtn!);
    await settle();

    // Write side: the stored anchor is the heading's own line (1), not the
    // exclusive block end (2, which equals the paragraph's start line).
    const saved = stores.diff.getDraftCommentsForPath("doc.md");
    expect(saved.length).toBe(1);
    expect(saved[0]!.line).toBe(1);

    // Read side: exactly one gutter entry — the card is not duplicated across
    // the two abutting blocks.
    expect(container.querySelectorAll("[data-gutter-key]").length).toBe(1);
  });

  // Read-side heal for rows ALREADY stored by the pre-fix write path: a draft
  // whose anchor end equals the next block's start line (the old off-by-one)
  // must still render exactly once. The write-side fix cannot retroactively
  // correct such rows, so cardsForRange itself must not place one card in two
  // blocks.
  it("(gutter) a draft with a legacy boundary anchor renders exactly one gutter card", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Heading\nadjacent paragraph\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewGutter(stores);
    await settle();

    // A comment stored by the old buggy code: anchored to the heading block
    // [1,2) but with line = 2 (the exclusive end == the paragraph's start).
    stores.diff.addDraftComment({
      path: "doc.md",
      line: 2,
      startLine: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "legacy boundary draft",
    });
    await settle();

    expect(stores.diff.getDraftCommentsForPath("doc.md").length).toBe(1);
    expect(container.querySelectorAll("[data-gutter-key]").length).toBe(1);
  });

  it("(gutter) renders a persisted review thread as a gutter card", async () => {
    const stores = makeStores({
      reviewThreads: [
        makeReviewThread({
          id: 1,
          path: "doc.md",
          line: 1,
          side: "RIGHT",
          comments: [
            { id: 9, author: "user", body: "persisted note", created_at: "", sent_to_agent: false },
          ],
        }),
      ],
    });
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewGutter(stores);
    await settle();

    const card = container.querySelector(".comment-gutter .review-thread");
    expect(card).toBeTruthy();
    expect(card?.textContent).toContain("persisted note");
  });

  it("(gutter) a review thread on a different path does not render here", async () => {
    const stores = makeStores({
      reviewThreads: [
        makeReviewThread({ id: 2, path: "other.md", line: 1, side: "RIGHT" }),
      ],
    });
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewGutter(stores);
    await settle();

    expect(container.querySelector(".comment-gutter .review-thread")).toBeNull();
  });

  it("(gutter) a hidden review thread still renders (as the hidden stub, not filtered out)", async () => {
    const stores = makeStores({
      reviewThreads: [
        makeReviewThread({ id: 3, path: "doc.md", line: 1, side: "RIGHT", hidden: true }),
      ],
    });
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewGutter(stores);
    await settle();

    const card = container.querySelector(".comment-gutter .review-thread--hidden");
    expect(card).toBeTruthy();
  });

  it("(gutter) a block with comments carries .rmd-block--commented", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewGutter(stores);
    await settle();

    // No comments yet — no block should carry the marker.
    expect(container.querySelector(".rmd-block--commented")).toBeNull();

    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "marker test",
    });
    await settle();

    // At least one block should now carry .rmd-block--commented.
    const marked = container.querySelector(".rmd-block--commented");
    expect(marked).toBeTruthy();
    // A draft is a review comment → blue (comment) marker, not the ask marker.
    expect(marked!.classList.contains("rmd-block--commented-comment")).toBe(true);
    expect(marked!.classList.contains("rmd-block--commented-ask")).toBe(false);
  });

  it("(gutter) a block with an Ask-Claude thread carries the amber .rmd-block--commented-ask marker", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    // Serve the blob on mount, then a thread on createThread.
    let blobFetched = false;
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = typeof input === "string" ? input : (input as Request).url ?? "";
      if (!blobFetched && url.includes("/blob")) {
        blobFetched = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({ content: SAMPLE_MD, truncated: false }),
        } as Response;
      }
      const thread: AIThread = {
        id: 77,
        mr_id: 1,
        path: "doc.md",
        anchor_line: 1,
        anchor_side: "RIGHT",
        commit_sha: "abc",
        status: "open",
        created_at: new Date().toISOString(),
      };
      const question: AIQuestion = {
        id: 1,
        thread_id: 77,
        question: "what?",
        answer: "",
        citations_json: "[]",
        status: "queued",
        created_at: new Date().toISOString(),
      };
      return { ok: true, status: 200, json: async () => ({ thread, question }) } as Response;
    });

    const { container } = renderViewGutter(stores);
    await settle();

    await stores.ai.createThread({
      path: "doc.md",
      anchor_side: "RIGHT",
      anchor_line: 1,
      commit_sha: "abc",
      question: "what?",
    });
    await settle();

    const marked = container.querySelector(".rmd-block--commented");
    expect(marked).toBeTruthy();
    // An AI thread → amber (ask) marker, not the comment marker.
    expect(marked!.classList.contains("rmd-block--commented-ask")).toBe(true);
    expect(marked!.classList.contains("rmd-block--commented-comment")).toBe(false);
  });

  it("(gutter) a block with both a comment and an Ask-Claude thread carries both marker classes", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    let blobFetched = false;
    globalThis.fetch = vi.fn(async (input: unknown) => {
      const url = typeof input === "string" ? input : (input as Request).url ?? "";
      if (!blobFetched && url.includes("/blob")) {
        blobFetched = true;
        return {
          ok: true,
          status: 200,
          json: async () => ({ content: SAMPLE_MD, truncated: false }),
        } as Response;
      }
      const thread: AIThread = {
        id: 88,
        mr_id: 1,
        path: "doc.md",
        anchor_line: 1,
        anchor_side: "RIGHT",
        commit_sha: "abc",
        status: "open",
        created_at: new Date().toISOString(),
      };
      const question: AIQuestion = {
        id: 1,
        thread_id: 88,
        question: "q",
        answer: "",
        citations_json: "[]",
        status: "queued",
        created_at: new Date().toISOString(),
      };
      return { ok: true, status: 200, json: async () => ({ thread, question }) } as Response;
    });

    const { container } = renderViewGutter(stores);
    await settle();

    // A draft comment AND an AI thread on the same block (line 1).
    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "both kinds",
    });
    await stores.ai.createThread({
      path: "doc.md",
      anchor_side: "RIGHT",
      anchor_line: 1,
      commit_sha: "abc",
      question: "q",
    });
    await settle();

    const marked = container.querySelector(".rmd-block--commented");
    expect(marked).toBeTruthy();
    // Both kinds present → both classes (CSS renders a split blue/amber bar).
    expect(marked!.classList.contains("rmd-block--commented-comment")).toBe(true);
    expect(marked!.classList.contains("rmd-block--commented-ask")).toBe(true);
  });

  it("(gutter) hovering cross-links a card and its source block, and the jump button scrolls", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewGutter(stores);
    await settle();

    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "hover link",
    });
    await settle();

    const block = container.querySelector<HTMLElement>(".rmd-body [data-block-key]");
    const entry = container.querySelector<HTMLElement>(".comment-gutter__entry[data-gutter-key]");
    const gutter = container.querySelector<HTMLElement>(".comment-gutter");
    expect(block).toBeTruthy();
    expect(entry).toBeTruthy();
    expect(gutter).toBeTruthy();
    // The shared key value ties the card to its source block.
    expect(entry!.dataset.gutterKey).toBe(block!.dataset.blockKey);
    expect(block!.classList.contains("rmd-block--linked")).toBe(false);

    // Hovering the card highlights the source block (delegated mouseover).
    await fireEvent.mouseOver(entry!);
    await settle();
    expect(block!.classList.contains("rmd-block--linked")).toBe(true);
    // Leaving the gutter clears it.
    await fireEvent.mouseLeave(gutter!);
    await settle();
    expect(block!.classList.contains("rmd-block--linked")).toBe(false);

    // Reverse: hovering the block highlights the gutter card (the block uses an
    // imperative onmouseenter handler).
    await fireEvent.mouseEnter(block!);
    await settle();
    expect(entry!.classList.contains("comment-gutter__entry--linked")).toBe(true);
    await fireEvent.mouseLeave(block!);
    await settle();

    // The per-card jump button scrolls the source block into view.
    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView");
    const jump = entry!.querySelector<HTMLButtonElement>(".comment-gutter__jump");
    expect(jump).toBeTruthy();
    await fireEvent.click(jump!);
    expect(scrollSpy).toHaveBeenCalled();
  });

  it("(gutter) deleting the hovered card's draft clears its block's highlight", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    const { container } = renderViewGutter(stores);
    await settle();

    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "delete me",
    });
    await settle();

    const block = container.querySelector<HTMLElement>(".rmd-body [data-block-key]");
    const entry = container.querySelector<HTMLElement>(".comment-gutter__entry[data-gutter-key]");
    expect(block).toBeTruthy();
    expect(entry).toBeTruthy();
    await fireEvent.mouseOver(entry!);
    await settle();
    expect(block!.classList.contains("rmd-block--linked")).toBe(true);

    // The card is removed from under the pointer, so no mouseleave follows.
    const del = entry!.querySelector<HTMLButtonElement>('button[aria-label="Delete pending comment"]');
    expect(del).toBeTruthy();
    await fireEvent.click(del!);
    await settle();

    expect(container.querySelector(".comment-gutter__entry")).toBeNull();
    expect(block!.classList.contains("rmd-block--linked")).toBe(false);
  });

  it("(gutter) a hovered card's block loses its highlight when the view narrows to inline", async () => {
    // jsdom has no ResizeObserver; capture the view's so the test can narrow it.
    let resize: ((entries: { contentRect: { width: number } }[]) => void) | null = null;
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: (entries: { contentRect: { width: number } }[]) => void) {
          resize = cb;
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    try {
      const stores = makeStores();
      stores.diff.setActivePR("local", "demo", 1);

      const { container } = renderViewGutter(stores);
      await settle();

      stores.diff.addDraftComment({
        path: "doc.md",
        line: 1,
        side: "RIGHT",
        commitSha: "abc",
        body: "narrow me",
      });
      await settle();

      const block = container.querySelector<HTMLElement>(".rmd-body [data-block-key]");
      const entry = container.querySelector<HTMLElement>(".comment-gutter__entry[data-gutter-key]");
      expect(block).toBeTruthy();
      expect(entry).toBeTruthy();
      await fireEvent.mouseOver(entry!);
      await settle();
      expect(block!.classList.contains("rmd-block--linked")).toBe(true);

      // Too narrow for a gutter: the gutter goes, and the card moves inline.
      expect(resize).toBeTruthy();
      resize!([{ contentRect: { width: 500 } }]);
      await settle();

      expect(container.querySelector(".comment-gutter")).toBeNull();
      expect(container.querySelector(".rmd-thread-wrap")).toBeTruthy();
      expect(block!.classList.contains("rmd-block--linked")).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("(mermaid) renders a mermaid code block as an embedded SVG, not a raw code block", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        content: "# Title\n\n```mermaid\ngraph TD;\n  A-->B;\n```\n",
        truncated: false,
      }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();
    // Allow the lazy import + parse + render + DOM swap to resolve.
    for (let i = 0; i < 6 && !container.querySelector(".rmd-mermaid__svg"); i++) {
      await settle();
    }

    // The fenced block became a .rmd-mermaid holder, not a raw code block.
    expect(container.querySelector(".rmd-mermaid")).toBeTruthy();
    expect(container.querySelector("code.language-mermaid")).toBeNull();
    // The (mocked) SVG was injected and the source <pre> replaced.
    expect(container.querySelector(".rmd-mermaid__svg svg")).toBeTruthy();
    expect(container.querySelector(".rmd-mermaid__src")).toBeNull();
  });

  it("(mermaid) keeps the source visible and flags an error when a diagram fails to parse", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    // Force the parse guard to fail for this render (malformed diagram).
    // parse(..,{suppressErrors:true}) resolves false on bad syntax; the typed
    // overload doesn't include false, so cast for the mock.
    vi.mocked(mermaid.parse).mockResolvedValueOnce(false as never);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "```mermaid\nnot a real diagram\n```\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();
    for (let i = 0; i < 6 && !container.querySelector(".rmd-mermaid--error"); i++) {
      await settle();
    }

    const holder = container.querySelector(".rmd-mermaid");
    expect(holder).toBeTruthy();
    // Flagged as an error and the raw source stays visible as a fallback.
    expect(holder!.classList.contains("rmd-mermaid--error")).toBe(true);
    expect(container.querySelector(".rmd-mermaid__src")).toBeTruthy();
    expect(container.querySelector(".rmd-mermaid__svg")).toBeNull();
  });

  it("(links) headings get slug ids and an internal #link scrolls to the section", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        content: "# Data Flow\n\nJump to [the section](#data-flow).\n",
        truncated: false,
      }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    // The heading carries a GitHub-style slug id.
    const heading = container.querySelector<HTMLHeadingElement>("h1");
    expect(heading?.id).toBe("data-flow");

    // Clicking the internal link scrolls the target heading into view.
    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView");
    const link = container.querySelector<HTMLAnchorElement>('a[href="#data-flow"]');
    expect(link).toBeTruthy();
    await fireEvent.click(link!);
    expect(scrollSpy).toHaveBeenCalled();
    expect(scrollSpy.mock.instances[0]).toBe(heading);
  });

  it("(links) a heading with '+' gets the GitHub double-hyphen slug id", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "## Record schemas + serde\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    // "+" dropped, its two surrounding spaces each become a hyphen -> "--".
    expect(container.querySelector("h2")?.id).toBe("record-schemas--serde");
  });

  it("(links) duplicate heading text produces de-duplicated slug ids", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Setup\n\n## Setup\n\n### Setup\n", truncated: false }),
    }) as unknown as Response);

    const { container } = renderViewWithStores(stores);
    await settle();

    const ids = Array.from(container.querySelectorAll("h1, h2, h3")).map((h) => h.id);
    expect(ids).toEqual(["setup", "setup-1", "setup-2"]);
  });

  it("(links) relative markdown links are rewritten and open the target doc (with fragment) on click", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        content:
          "# Home\n\nSee [notes](notes.md), [deep](sub/x.md#usage) and [ext](https://example.com).\n",
        truncated: false,
      }),
    }) as unknown as Response);

    const opened: Array<[string, string | undefined]> = [];
    const { container } = render(RenderedMarkdownView, {
      props: {
        owner: "local",
        name: "demo",
        number: 1,
        path: "docs/home.md",
        sha: "abc",
        hunks: [],
        commentLayout: "gutter" as const,
        docHref: (t: string) => `/base/pulls/local/demo/1/doc?path=${encodeURIComponent(t)}`,
        openDoc: (t: string, f?: string) => {
          opened.push([t, f]);
        },
      },
      context: new Map([[STORES_KEY, stores]]),
    });
    await settle();

    // Bare relative link → same-directory doc path, no fragment.
    const notesLink = container.querySelector<HTMLAnchorElement>('a[data-doc-path="docs/notes.md"]');
    expect(notesLink).toBeTruthy();
    expect(notesLink!.dataset.docFragment).toBeUndefined();
    expect(notesLink!.getAttribute("href")).toBe(
      "/base/pulls/local/demo/1/doc?path=docs%2Fnotes.md",
    );

    // Link with a fragment → resolved path + fragment carried in href + dataset.
    const deepLink = container.querySelector<HTMLAnchorElement>('a[data-doc-path="docs/sub/x.md"]');
    expect(deepLink).toBeTruthy();
    expect(deepLink!.dataset.docFragment).toBe("usage");
    expect(deepLink!.getAttribute("href")).toBe(
      "/base/pulls/local/demo/1/doc?path=docs%2Fsub%2Fx.md#usage",
    );

    // External link untouched.
    const extLink = container.querySelector<HTMLAnchorElement>('a[href="https://example.com"]');
    expect(extLink).toBeTruthy();
    expect(extLink!.dataset.docPath).toBeUndefined();

    // Clicks open the target doc, passing the fragment when present.
    await fireEvent.click(notesLink!);
    await fireEvent.click(deepLink!);
    expect(opened).toEqual([
      ["docs/notes.md", undefined],
      ["docs/sub/x.md", "usage"],
    ]);
  });

  it("(links) scrolls to window.location.hash's section on render", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Intro\n\n## Data Flow\n\ntext\n", truncated: false }),
    }) as unknown as Response);

    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView");
    window.location.hash = "#data-flow";
    try {
      const { container } = renderViewWithStores(stores);
      await settle();
      const heading = container.querySelector<HTMLElement>("#data-flow");
      expect(heading).toBeTruthy();
      // Scroll is deferred via requestAnimationFrame, so wait for it.
      await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
      expect(scrollSpy.mock.instances[0]).toBe(heading);
    } finally {
      window.location.hash = "";
    }
  });

  it("(inline, default) commentLayout omitted — draft still renders as .rmd-thread-wrap", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    // Default (no commentLayout prop) must remain inline.
    const { container } = renderViewWithStores(stores);
    await settle();

    stores.diff.addDraftComment({
      path: "doc.md",
      line: 1,
      side: "RIGHT",
      commitSha: "abc",
      body: "inline check",
    });
    await settle();

    expect(container.querySelector(".rmd-thread-wrap")).toBeTruthy();
    // No gutter column in inline mode.
    expect(container.querySelector(".rmd-gutter-col")).toBeNull();
  });

  // Inline markup whose delimiters straddle a soft-wrapped source line
  // used to break: the body was rendered by splitting each block's raw on
  // \n and parsing every line independently, so `**foo` / `bar**` on
  // adjacent lines parsed as literal asterisks. A bold phrase at the start
  // of a bullet is long enough to wrap, which is how this surfaced.
  async function renderMarkdown(stores: ReturnType<typeof makeStores>, content: string) {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content, truncated: false }),
    }) as unknown as Response);
    const { container } = renderViewWithStores(stores);
    await settle();
    return container;
  }

  it("bolds a bullet that leads with bold text", async () => {
    const container = await renderMarkdown(makeStores(), "- **Server**: description here\n");
    const strong = container.querySelector(".rmd-body li strong");
    expect(strong?.textContent).toBe("Server");
  });

  it("bolds a bullet whose bold phrase wraps across a source line", async () => {
    const container = await renderMarkdown(
      makeStores(),
      "- **This leading phrase is bold and it\n  wraps to a second source line** then plain.\n",
    );
    const strong = container.querySelector(".rmd-body li strong");
    expect(strong?.textContent).toBe(
      "This leading phrase is bold and it wraps to a second source line",
    );
  });

  it("bolds a paragraph whose bold phrase wraps across a source line", async () => {
    const container = await renderMarkdown(
      makeStores(),
      "A paragraph with **bold that wraps across\nthe newline boundary** here.\n",
    );
    const strong = container.querySelector(".rmd-body p strong");
    expect(strong?.textContent).toBe("bold that wraps across the newline boundary");
  });

  it("still gives each soft-wrapped source line its own anchor span", async () => {
    const container = await renderMarkdown(makeStores(), "Line one.\nLine two.\n");
    const anchors = container.querySelectorAll(".rmd-body p .rmd-anchor");
    expect(anchors[0]?.getAttribute("data-anchor-line")).toBe("1");
    expect(anchors[1]?.getAttribute("data-anchor-line")).toBe("2");
  });

  // Line-level uncommitted-text highlight (uncommittedLines prop). This is a
  // distinct, line-level mechanism from the block-level .rmd-changed (hunks)
  // marker exercised throughout the tests above; it marks per-source-line
  // .rmd-anchor spans directly by line-number membership in the set.
  //
  // Fixture: "# Title\n\ncommitted para\n\nedited para\n" ->
  // heading on source line 1, "committed para" on line 3, "edited para" on
  // line 5 (verified against marked's lexer token boundaries).
  const UNCOMMITTED_MD = "# Title\n\ncommitted para\n\nedited para\n";

  it("(uncommitted) marks the uncommitted line's anchor span, leaving a committed line's span unmarked", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: UNCOMMITTED_MD, truncated: false }),
    }) as unknown as Response);

    const { container } = render(RenderedMarkdownView, {
      props: {
        owner: "local",
        name: "demo",
        number: 1,
        path: "doc.md",
        sha: "abc",
        hunks: [],
        uncommittedLines: new Set([5]),
      },
      context: new Map([[STORES_KEY, stores]]),
    });
    await settle();

    // "edited para" (line 5) is uncommitted -> marked.
    const marked = container.querySelector('.rmd-anchor[data-anchor-line="5"]');
    expect(marked?.classList.contains("rmd-uncommitted")).toBe(true);
    // "committed para" (line 3) is not in the set -> not marked.
    const other = container.querySelector('.rmd-anchor[data-anchor-line="3"]');
    expect(other?.classList.contains("rmd-uncommitted")).toBe(false);
  });

  it("(uncommitted) with no uncommittedLines prop, no anchor span is marked", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);

    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: UNCOMMITTED_MD, truncated: false }),
    }) as unknown as Response);

    // No uncommittedLines prop at all (default undefined).
    const { container } = renderViewWithStores(stores);
    await settle();

    // Sanity: the anchors did render.
    expect(container.querySelectorAll(".rmd-anchor").length).toBeGreaterThan(0);
    expect(container.querySelector(".rmd-uncommitted")).toBeNull();
  });
});

describe("RenderedMarkdownView onrendered", () => {
  it("hands the host the doc body only once the doc has loaded", async () => {
    let resolve!: (res: Response) => void;
    globalThis.fetch = vi.fn(() => new Promise<Response>((r) => (resolve = r)));
    const onrendered = vi.fn();
    renderViewWithStores(makeStores(), undefined, { onrendered });
    await settle();
    expect(onrendered).not.toHaveBeenCalled();

    resolve({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Guide\n\n## Install\n", truncated: false }),
    } as unknown as Response);
    await settle();
    expect(onrendered).toHaveBeenCalledTimes(1);
    const body = onrendered.mock.calls[0]![0] as HTMLElement;
    expect(body.classList.contains("rmd-body")).toBe(true);
    expect(body.querySelector("h2")?.id).toBe("install");
  });

  it("does not count a new draft comment as a render", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "# Guide\n\nSome text.\n", truncated: false }),
    }) as unknown as Response);
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);
    const onrendered = vi.fn();
    const { container } = renderViewWithStores(stores, undefined, { onrendered });
    await settle();
    stores.diff.addDraftComment({ path: "doc.md", line: 3, side: "RIGHT", commitSha: "abc", body: "a draft" });
    await settle();
    // The draft really landed (its inline card mounted), so the view did update.
    expect(container.querySelector(".rmd-thread-wrap")).toBeTruthy();
    expect(onrendered).toHaveBeenCalledTimes(1);
  });
});

describe("RenderedMarkdownView heading anchors", () => {
  it("(links) a heading named after a page property keeps its slug id, and a #link to it scrolls", async () => {
    const stores = makeStores();
    stores.diff.setActivePR("local", "demo", 1);
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content: "## Links\n\n## Title\n\nSee [the links](#links).\n", truncated: false }),
    }) as unknown as Response);
    const { container } = renderViewWithStores(stores);
    await settle();
    const headings = Array.from(container.querySelectorAll<HTMLHeadingElement>("h2"));
    expect(headings.map((h) => h.id)).toEqual(["links", "title"]);
    const scrollSpy = vi.spyOn(Element.prototype, "scrollIntoView");
    await fireEvent.click(container.querySelector<HTMLAnchorElement>('a[href="#links"]')!);
    expect(scrollSpy.mock.contexts.at(-1)).toBe(headings[0]);
  });

  it("(links) keeps only a heading's id, and still drops a clobbering id or name elsewhere", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        content:
          '<h2 id="title" onclick="alert(1)">T</h2>\n\n' +
          '<p id="links">A paragraph.</p>\n\n<img name="cookie" src="x.png">\n',
        truncated: false,
      }),
    }) as unknown as Response);
    const { container } = renderView();
    await settle();
    // Keeping the id must not keep the heading's other attributes: the hook
    // skips every check on what it keeps.
    const heading = container.querySelector(".rmd-body h2");
    expect(heading?.id).toBe("title");
    expect(heading?.hasAttribute("onclick")).toBe(false);
    expect(container.querySelector(".rmd-body p")?.hasAttribute("id")).toBe(false);
    expect(container.querySelector(".rmd-body img")?.hasAttribute("name")).toBe(false);
  });
});

describe("RenderedMarkdownView same-doc jumps", () => {
  function serve(content: string): void {
    globalThis.fetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ content, truncated: false }),
    }) as unknown as Response);
  }

  // A plain left click. Returns whether a handler prevented its default.
  function click(link: Element): boolean {
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    link.dispatchEvent(event);
    return event.defaultPrevented;
  }

  const docHref = (p: string) => `/pulls/local/demo/1/doc?path=${encodeURIComponent(p)}`;

  it("(docs mode) a same-doc link reports the jump, then scrolls", async () => {
    serve("[go](#links)\n\n## Links\n");
    const onsectionjump = vi.fn();
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const { container } = renderViewWithStores(makeStores(), undefined, { onsectionjump });
    await settle();
    expect(click(container.querySelector('a[href="#links"]')!)).toBe(true);
    expect(onsectionjump).toHaveBeenCalledWith("links");
    expect(scroll.mock.contexts.at(-1)).toBe(container.querySelector("#links"));
    expect(onsectionjump.mock.invocationCallOrder[0]).toBeLessThan(
      scroll.mock.invocationCallOrder.at(-1)!,
    );
  });

  it("(docs mode) a link to a section of this doc by filename jumps in place", async () => {
    serve("[t](doc.md#title)\n\n## Title\n");
    const onsectionjump = vi.fn();
    const openDoc = vi.fn();
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView");
    const { container } = renderViewWithStores(makeStores(), undefined, {
      onsectionjump,
      openDoc,
      docHref,
    });
    await settle();
    expect(click(container.querySelector('a[data-doc-path="doc.md"]')!)).toBe(true);
    expect(openDoc).not.toHaveBeenCalled();
    expect(onsectionjump).toHaveBeenCalledWith("title");
    expect(scroll.mock.contexts.at(-1)).toBe(container.querySelector("#title"));
  });

  it("(docs mode) a link to this doc with no section, or to a missing one, still opens the doc", async () => {
    serve("[top](doc.md) and [gone](doc.md#nope)\n\n## Title\n");
    const onsectionjump = vi.fn();
    const openDoc = vi.fn();
    const { container } = renderViewWithStores(makeStores(), undefined, {
      onsectionjump,
      openDoc,
      docHref,
    });
    await settle();
    const [top, gone] = Array.from(container.querySelectorAll('a[data-doc-path="doc.md"]'));
    click(top!);
    click(gone!);
    expect(openDoc.mock.calls).toEqual([
      ["doc.md", undefined],
      ["doc.md", "nope"],
    ]);
    expect(onsectionjump).not.toHaveBeenCalled();
  });
});
