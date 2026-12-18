import type { Page, Route } from "@playwright/test";

// Local worktree fixture — owner "local", repo "myproject", worktree ID 7.
// The worktree ID is used as the PR number in the local-pulls URL pattern
// /pulls/local/<repo_name>/<id> and in worktree API calls /worktrees/<id>/...
const LOCAL_WORKTREE_ID = 7;
const LOCAL_REPO_NAME = "myproject";
const LOCAL_DOC_CONTENT =
  "# Hello\n\nsome text here\n\n" +
  // A bullet whose bold phrase wraps across a source line — regression
  // fixture for inline markup that straddles a soft-wrapped boundary.
  "- **This leading phrase is bold and it\n  wraps to a second source line** then plain.\n\n" +
  "[details section](links.md#details)\n";
const LOCAL_DIAGRAM_CONTENT = "# Diagram\n\n```mermaid\ngraph TD;\n  A-->B;\n```\n";
const LOCAL_LINKS_CONTENT =
  "# Top\n\n[jump to details](#details) or [see the readme](README.md)\n\n" +
  "[jump to title](#title)\n\n" +
  // A link to a section of this same doc written with its file name.
  "[title by filename](links.md#title)\n\n" +
  "Filler paragraph for scroll distance.\n\n".repeat(40) +
  "## Details\n\nThe details section.\n\n" +
  // "title" names a document property, so DOMPurify used to strip this
  // heading's id, and the link above did nothing.
  "## Title\n\nThe title section.\n";
// outline.md: a long doc for the Contents popover. One h1, wrapped in a
// centered title block as READMEs often are, over two more levels; an h4
// below the three-level cutoff; a raw-HTML heading (which has no id); and
// enough chapters that the list must scroll. Served by path only, so the
// Docs palette tests' listing is unchanged.
const OUTLINE_FILLER = "Filler paragraph for scroll distance.\n\n";
const LOCAL_OUTLINE_CONTENT =
  '<div align="center">\n\n# Manual\n\n</div>\n\nIntro.\n\n' +
  "## Install\n\n" + OUTLINE_FILLER.repeat(15) +
  "### From source\n\n" + OUTLINE_FILLER.repeat(15) +
  "#### Build flags\n\n" + OUTLINE_FILLER.repeat(5) +
  "<h2>Appendix</h2>\n\n" + OUTLINE_FILLER.repeat(15) +
  Array.from({ length: 24 }, (_, i) => `## Chapter ${i + 1}\n\n` + OUTLINE_FILLER.repeat(8)).join("");
const LOCAL_PLAIN_CONTENT = "Just a paragraph, with no headings.\n";
// long-block.md: one list long enough to scroll down while a comment on it
// is open, a paragraph after it for a comment whose spot is below the view,
// and a heading to jump to with Contents. Served by path only, so the Docs
// palette tests' listing is unchanged.
const LOCAL_LONG_BLOCK_CONTENT =
  "# Notes\n\nIntro.\n\n" +
  Array.from({ length: 120 }, (_, i) => `- Item ${i + 1}`).join("\n") + "\n\n" +
  "## Later\n\nThe last paragraph.\n";
// viz.html: a self-contained page, the kind docs mode shows live in a
// frame. Its script shows that scripts run, and the #later link with two
// tall sections is an in-page jump. It ends with </html>, so the base the
// view appends lands after it. Served by path only, so the Docs palette
// tests' listing is unchanged.
const LOCAL_HTML_CONTENT =
  '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Viz</title>\n' +
  "<style>body { margin: 0; font-family: sans-serif; } section { min-height: 1500px; }</style>\n" +
  "</head>\n<body>\n" +
  '<nav><a href="#later">Jump to later</a></nav>\n' +
  '<section id="intro"><h1>Viz</h1><p id="status">Script has not run</p></section>\n' +
  '<section id="later"><h2>Later</h2></section>\n' +
  '<script>document.getElementById("status").textContent = "Script ran";</script>\n' +
  "</body>\n</html>\n";
// dark.html: a page that declares a dark color scheme and sets no
// background, relying on the browser for a dark canvas.
const LOCAL_DARK_HTML_CONTENT =
  '<!DOCTYPE html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<title>Dark</title>\n' +
  "<style>:root { color-scheme: dark; } body { margin: 0; font-family: sans-serif; }</style>\n" +
  '</head>\n<body>\n<p id="status">Dark page</p>\n</body>\n</html>\n';

// The local worktree's head commit. Threads anchored here read as
// current rather than rebased away, and it is what
// diffStore.getCurrentCommitSha() resolves to in the head scope.
export const LOCAL_HEAD_SHA = "abc1234def5678901234567890abcdef12345678";

// One modified file with real hunk lines, served as the local worktree's
// head-scope diff. RIGHT-side anchors exist at new_num 10, 11 and 12, so
// a review thread on any of those has a .line-wrap to be placed on;
// anything anchored elsewhere (or in another file) has none, which is
// what the reachability tests need in order to fail without the floor.
export const LOCAL_DIFF_FILE_PATH = "internal/api/handler.go";
const LOCAL_DIFF_FILES = [
  {
    path: LOCAL_DIFF_FILE_PATH,
    old_path: LOCAL_DIFF_FILE_PATH,
    status: "modified",
    is_binary: false,
    is_whitespace_only: false,
    additions: 1,
    deletions: 0,
    hunks: [
      {
        old_start: 10,
        old_count: 2,
        new_start: 10,
        new_count: 3,
        section: "func Handle",
        lines: [
          { type: "context", content: "\tctx := r.Context()", old_num: 10, new_num: 10 },
          { type: "add", content: "\tlog.Println(\"handling\")", new_num: 11 },
          { type: "context", content: "\treturn nil", old_num: 11, new_num: 12 },
        ],
      },
    ],
  },
];

const localWorktreePull = {
  ID: LOCAL_WORKTREE_ID,
  RepoID: 99,
  GitHubID: 0,
  Number: LOCAL_WORKTREE_ID,
  URL: "",
  Title: "Local worktree: myproject",
  Author: "",
  State: "open",
  IsDraft: false,
  Body: "",
  HeadBranch: "main",
  BaseBranch: "main",
  Additions: 0,
  Deletions: 0,
  CommentCount: 0,
  ReviewDecision: "",
  CIStatus: "",
  CIChecksJSON: "[]",
  CreatedAt: "2026-06-01T00:00:00Z",
  UpdatedAt: "2026-06-01T00:00:00Z",
  LastActivityAt: "2026-06-01T00:00:00Z",
  MergedAt: null,
  ClosedAt: null,
  KanbanStatus: "new",
  Starred: false,
  repo_owner: "local",
  repo_name: LOCAL_REPO_NAME,
  platform_host: "",
  worktree_links: [],
};

const localWorktrees = {
  worktrees: [
    {
      id: LOCAL_WORKTREE_ID,
      repo_owner: "local",
      repo_name: LOCAL_REPO_NAME,
      path: "/home/dev/myproject",
      branch: "main",
      head_sha: "abc123",
      is_detached: false,
      is_locked: false,
      is_prunable: false,
      discovered_at: "2026-06-01T00:00:00Z",
      last_seen_at: "2026-06-01T00:00:00Z",
    },
  ],
};

const pulls = [
  {
    ID: 1,
    RepoID: 1,
    GitHubID: 101,
    Number: 42,
    URL: "https://github.com/acme/widgets/pull/42",
    Title: "Add browser regression coverage",
    Author: "marius",
    State: "open",
    IsDraft: false,
    Body: "Adds Playwright smoke tests for workspace panel.",
    HeadBranch: "feature/playwright",
    BaseBranch: "main",
    Additions: 120,
    Deletions: 12,
    CommentCount: 3,
    ReviewDecision: "APPROVED",
    CIStatus: "success",
    CIChecksJSON: "[]",
    CreatedAt: "2026-03-29T14:00:00Z",
    UpdatedAt: "2026-03-30T14:00:00Z",
    LastActivityAt: "2026-03-30T14:00:00Z",
    MergedAt: null,
    ClosedAt: null,
    KanbanStatus: "reviewing",
    Starred: false,
    repo_owner: "acme",
    repo_name: "widgets",
    platform_host: "github.com",
    worktree_links: [],
  },
  {
    ID: 2,
    RepoID: 2,
    GitHubID: 201,
    Number: 42,
    URL: "https://example.com/acme/widgets/pull/42",
    Title: "Mirror host stub PR",
    Author: "marius",
    State: "open",
    IsDraft: false,
    Body: "",
    HeadBranch: "mirror/stub",
    BaseBranch: "main",
    Additions: 1,
    Deletions: 0,
    CommentCount: 0,
    ReviewDecision: "",
    CIStatus: "success",
    CIChecksJSON: "[]",
    CreatedAt: "2026-03-29T14:00:00Z",
    UpdatedAt: "2026-03-30T14:00:00Z",
    LastActivityAt: "2026-03-30T14:00:00Z",
    MergedAt: null,
    ClosedAt: null,
    KanbanStatus: "new",
    Starred: false,
    repo_owner: "acme",
    repo_name: "widgets",
    platform_host: "example.com",
    worktree_links: [],
  },
  {
    ID: 3,
    RepoID: 1,
    GitHubID: 301,
    Number: 55,
    URL: "https://github.com/acme/widgets/pull/55",
    Title: "Refactor theme system",
    Author: "luisa",
    State: "open",
    IsDraft: false,
    Body: "Consolidates theme tokens.",
    HeadBranch: "refactor/theme",
    BaseBranch: "main",
    Additions: 80,
    Deletions: 40,
    CommentCount: 0,
    ReviewDecision: "",
    CIStatus: "pending",
    CIChecksJSON: "[]",
    CreatedAt: "2026-03-29T14:00:00Z",
    UpdatedAt: "2026-03-30T14:00:00Z",
    LastActivityAt: "2026-03-30T14:00:00Z",
    MergedAt: null,
    ClosedAt: null,
    KanbanStatus: "new",
    Starred: false,
    repo_owner: "acme",
    repo_name: "widgets",
    platform_host: "github.com",
    worktree_links: [
      {
        worktree_key: "projects/theme-rework",
        worktree_branch: "refactor/theme",
      },
    ],
  },
];

const issues = [
  {
    ID: 2,
    RepoID: 1,
    GitHubID: 202,
    Number: 7,
    URL: "https://github.com/acme/widgets/issues/7",
    Title: "Theme toggle does not stick",
    Author: "marius",
    State: "open",
    Body: "",
    CommentCount: 1,
    LabelsJSON: "[]",
    CreatedAt: "2026-03-28T14:00:00Z",
    UpdatedAt: "2026-03-30T14:00:00Z",
    LastActivityAt: "2026-03-30T14:00:00Z",
    ClosedAt: null,
    Starred: false,
    repo_owner: "acme",
    repo_name: "widgets",
  },
];

const repos = [
  {
    ID: 1,
    Owner: "acme",
    Name: "widgets",
    AllowSquashMerge: true,
    AllowMergeCommit: true,
    AllowRebaseMerge: true,
    LastSyncStartedAt: "2026-03-30T14:00:00Z",
    LastSyncCompletedAt: "2026-03-30T14:00:30Z",
    LastSyncError: "",
    CreatedAt: "2026-03-01T00:00:00Z",
  },
];

const syncStatus = {
  running: false,
  last_run_at: "2026-03-30T14:00:30Z",
  last_error: "",
};

function makeRateLimits() {
  const now = Date.now();
  return {
    hosts: {
      "github.com": {
        requests_hour: 188,
        rate_remaining: 4812,
        rate_limit: 5000,
        rate_reset_at: new Date(now + 42 * 60_000).toISOString(),
        hour_start: new Date(now - 18 * 60_000).toISOString(),
        sync_throttle_factor: 1,
        sync_paused: false,
        reserve_buffer: 200,
        known: true,
        budget_limit: 500,
        budget_spent: 42,
        budget_remaining: 458,
        gql_remaining: 4950,
        gql_limit: 5000,
        gql_reset_at: new Date(now + 38 * 60_000).toISOString(),
        gql_known: true,
      },
    },
  };
}

// --- Review-threads mock state (stateful across GET/POST within a test) ---
//
// A module-scoped in-memory store so a thread created via POST is returned
// by a subsequent GET, mirroring the real server. Reset at the top of
// mockApi() so each test starts clean regardless of module/worker reuse
// across the spec file. Field names are snake_case, matching
// ReviewThreadDraft / ReviewThreadResponse in the generated API schema.

interface ReviewThreadDraftCommentRecord {
  author: "user" | "agent";
  body: string;
}

interface ReviewThreadDraftRecord {
  path: string;
  side: "LEFT" | "RIGHT";
  line: number;
  start_line?: number;
  commit_sha: string;
  body: string;
  comments?: ReviewThreadDraftCommentRecord[];
}

// One create-review-threads POST body, recorded verbatim so tests can
// assert `mode` (persist-only vs act-immediately) and per-doc scope (which
// paths were actually sent) without re-deriving it from the DOM.
export interface CreateReviewThreadsRequestRecord {
  mode?: "discuss-first" | "act-immediately" | "persist-only";
  threads: ReviewThreadDraftRecord[];
}

interface ReviewThreadCommentRecord {
  id: number;
  author: "user" | "agent";
  body: string;
  created_at: string;
  sent_to_agent: boolean;
  edited_at?: string;
}

export interface ReviewThreadRecord {
  id: number;
  path: string;
  side: "LEFT" | "RIGHT";
  line: number;
  start_line?: number;
  commit_sha: string;
  status: "open" | "discussed" | "applied" | "resolved";
  hidden: boolean;
  writes_allowed: boolean;
  created_at: string;
  updated_at: string;
  comments: ReviewThreadCommentRecord[];
}

let createdReviewThreads: ReviewThreadRecord[] = [];
let reviewThreadsRequests: CreateReviewThreadsRequestRecord[] = [];
let nextReviewThreadId = 1;
let nextReviewCommentId = 1;

// Fixed RFC3339 timestamp stamped onto a comment's edited_at by the edit
// handler below. Any non-empty value satisfies the UI's `{#if c.edited_at}`
// truthiness check; tests don't assert the specific value.
const EDITED_AT_FIXED = "2026-06-02T12:00:00Z";

// Read back every create-threads POST body sent this test.
export function getReviewThreadsRequests(): CreateReviewThreadsRequestRecord[] {
  return reviewThreadsRequests;
}

// Read back the thread list the mock is currently serving (i.e. what a
// subsequent GET would return) — used to assert a thread was persisted.
export function getCreatedReviewThreads(): ReviewThreadRecord[] {
  return createdReviewThreads;
}

// Pre-load a thread so a GET returns it without the test having to draft
// and submit one first — for tests about how an ALREADY-persisted thread
// behaves (placement, reachability) rather than about creating one.
//
// Call from the test body, never from a fixture that runs before
// mockApi(): mockApi() clears this state so each test starts clean.
export function seedReviewThread(over: Partial<ReviewThreadRecord> = {}): ReviewThreadRecord {
  const now = "2026-06-01T00:00:00Z";
  const id = nextReviewThreadId++;
  const record: ReviewThreadRecord = {
    id,
    path: LOCAL_DIFF_FILE_PATH,
    side: "RIGHT",
    line: 11,
    commit_sha: LOCAL_HEAD_SHA,
    status: "open",
    hidden: false,
    writes_allowed: true,
    created_at: now,
    updated_at: now,
    comments: [{
      id: nextReviewCommentId++,
      author: "user",
      body: `seeded thread ${id}`,
      created_at: now,
      sent_to_agent: false,
    }],
    ...over,
  };
  createdReviewThreads.push(record);
  return record;
}

async function fulfillJson(route: Route, body: unknown, status = 200): Promise<void> {
  await route.fulfill({
    status,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
}

export async function mockApi(page: Page): Promise<void> {
  // Reset the review-threads mock state so each test starts clean,
  // regardless of module/worker reuse across the spec file.
  createdReviewThreads = [];
  reviewThreadsRequests = [];
  nextReviewThreadId = 1;
  nextReviewCommentId = 1;

  // Deep-clone so mutations (e.g. PATCH) don't leak between tests.
  // Append the local-worktree pull so it appears in the sidebar list and
  // the singlePrMatch handler can find it by owner/name/number.
  const localPulls: (typeof pulls[number] | typeof localWorktreePull)[] = [
    ...JSON.parse(JSON.stringify(pulls)),
    JSON.parse(JSON.stringify(localWorktreePull)),
  ];

  await page.route("**/api/v1/**", async (route) => {
    const url = new URL(route.request().url());
    const { pathname } = url;
    const method = route.request().method();

    if (method === "GET" && pathname === "/api/v1/pulls") {
      await fulfillJson(route, localPulls);
      return;
    }

    const singlePrMatch = pathname.match(
      /^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/,
    );
    if (method === "GET" && singlePrMatch) {
      const prOwner = singlePrMatch[1];
      const prName = singlePrMatch[2];
      const prNumber = parseInt(singlePrMatch[3]!, 10);
      const pr = localPulls.find(
        (p) =>
          p.repo_owner === prOwner &&
          p.repo_name === prName &&
          p.Number === prNumber,
      );
      if (pr) {
        await fulfillJson(route, {
          merge_request: pr,
          repo_owner: pr.repo_owner,
          repo_name: pr.repo_name,
          detail_loaded: true,
          detail_fetched_at: "2026-03-30T14:00:00Z",
          worktree_links: pr.worktree_links,
        });
      } else {
        await fulfillJson(
          route,
          { error: "Not found" },
          404,
        );
      }
      return;
    }

    if (method === "GET" && pathname === "/api/v1/issues") {
      await fulfillJson(route, issues);
      return;
    }

    if (method === "GET" && pathname === "/api/v1/repos") {
      await fulfillJson(route, repos);
      return;
    }

    if (method === "GET" && pathname === "/api/v1/sync/status") {
      await fulfillJson(route, syncStatus);
      return;
    }

    if (method === "GET" && pathname === "/api/v1/rate-limits") {
      await fulfillJson(route, makeRateLimits());
      return;
    }

    if (method === "POST" && pathname === "/api/v1/sync") {
      await fulfillJson(route, undefined, 202);
      return;
    }

    const patchPrMatch = pathname.match(
      /^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)$/,
    );
    if (method === "PATCH" && patchPrMatch) {
      const prOwner = patchPrMatch[1];
      const prName = patchPrMatch[2];
      const prNumber = parseInt(patchPrMatch[3]!, 10);
      const pr = localPulls.find(
        (p) =>
          p.repo_owner === prOwner &&
          p.repo_name === prName &&
          p.Number === prNumber,
      );
      if (!pr) {
        await fulfillJson(route, { title: "Not found" }, 404);
        return;
      }
      const reqBody = JSON.parse(
        (await route.request().postData()) ?? "{}",
      );
      if (reqBody.title !== undefined) pr.Title = reqBody.title;
      if (reqBody.body !== undefined) pr.Body = reqBody.body;
      await fulfillJson(route, {
        merge_request: pr,
        repo_owner: pr.repo_owner,
        repo_name: pr.repo_name,
        detail_loaded: true,
        detail_fetched_at: "2026-03-30T14:00:00Z",
        worktree_links: pr.worktree_links,
      });
      return;
    }

    // --- Local worktree endpoints ---

    if (method === "GET" && pathname === "/api/v1/worktrees") {
      await fulfillJson(route, localWorktrees);
      return;
    }

    if (method === "GET" && pathname === "/api/v1/worktrees/running-turns") {
      await fulfillJson(route, { worktree_ids: [] });
      return;
    }

    const markdownFilesMatch = pathname.match(
      /^\/api\/v1\/worktrees\/(\d+)\/markdown-files$/,
    );
    if (method === "GET" && markdownFilesMatch) {
      await fulfillJson(route, { files: ["README.md", "diagram.md", "links.md"] });
      return;
    }

    // Blob endpoint — serves live working-tree content for the doc review.
    // Pattern: /api/v1/repos/<owner>/<name>/pulls/<number>/blob?path=...&sha=WORKING-TREE
    const blobMatch = pathname.match(
      /^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/blob$/,
    );
    if (method === "GET" && blobMatch) {
      const blobOwner = blobMatch[1];
      const blobPath = url.searchParams.get("path") ?? "";
      if (blobOwner === "local" && blobPath === "README.md") {
        await fulfillJson(route, { content: LOCAL_DOC_CONTENT, truncated: false });
      } else if (blobOwner === "local" && blobPath === "diagram.md") {
        await fulfillJson(route, { content: LOCAL_DIAGRAM_CONTENT, truncated: false });
      } else if (blobOwner === "local" && blobPath === "links.md") {
        await fulfillJson(route, { content: LOCAL_LINKS_CONTENT, truncated: false });
      } else if (blobOwner === "local" && blobPath === "outline.md") {
        await fulfillJson(route, { content: LOCAL_OUTLINE_CONTENT, truncated: false });
      } else if (blobOwner === "local" && blobPath === "plain.md") {
        await fulfillJson(route, { content: LOCAL_PLAIN_CONTENT, truncated: false });
      } else if (blobOwner === "local" && blobPath === "long-block.md") {
        await fulfillJson(route, { content: LOCAL_LONG_BLOCK_CONTENT, truncated: false });
      } else if (blobOwner === "local" && blobPath === "viz.html") {
        await fulfillJson(route, { content: LOCAL_HTML_CONTENT, truncated: false });
      } else if (blobOwner === "local" && blobPath === "dark.html") {
        await fulfillJson(route, { content: LOCAL_DARK_HTML_CONTENT, truncated: false });
      } else {
        await fulfillJson(route, { error: "Not found" }, 404);
      }
      return;
    }

    // The diff, in two distinct roles.
    //
    // With no scope params it is DiffView's own head-scope diff, and for
    // a local worktree it serves LOCAL_DIFF_FILES so the diff pane has
    // real lines with real (path, line, side) anchors to place review
    // threads against.
    //
    // With ?commit=... it is DocReviewSurface's working-tree-vs-HEAD
    // fetch, used only to compute per-line "uncommitted" highlighting
    // for the open doc (RenderedMarkdownView's uncommittedLines prop ->
    // .rmd-uncommitted on the matching .rmd-anchor span). That keeps
    // defaulting to no added lines for any file, so every doc-review
    // test's rendering is unaffected; the "uncommitted highlight" tests
    // override this route per-test via page.route() to inject (or
    // explicitly withhold) an added line for README.md.
    const diffMatch = pathname.match(
      /^\/api\/v1\/repos\/([^/]+)\/([^/]+)\/pulls\/(\d+)\/diff$/,
    );
    if (method === "GET" && diffMatch) {
      const scoped = url.searchParams.has("commit") ||
        url.searchParams.has("from") ||
        url.searchParams.has("from_patchset");
      const serveFiles = diffMatch[1] === "local" && !scoped;
      await fulfillJson(route, {
        stale: false,
        whitespace_only_count: 0,
        files: serveFiles ? LOCAL_DIFF_FILES : [],
      });
      return;
    }

    // Review threads for local worktree — stateful in-memory store: GET
    // lists whatever has been created so far; POST appends threads built
    // from the request's drafts, preserving path/side/line/start_line/
    // commit_sha so each thread anchors to the same doc block the draft
    // was made on.
    const reviewThreadsMatch = pathname.match(
      /^\/api\/v1\/repos\/local\/[^/]+\/pulls\/\d+\/review-threads$/,
    );
    if (method === "GET" && reviewThreadsMatch) {
      await fulfillJson(route, { threads: createdReviewThreads });
      return;
    }
    if (method === "POST" && reviewThreadsMatch) {
      const body = JSON.parse(
        (await route.request().postData()) ?? "{}",
      ) as CreateReviewThreadsRequestRecord;
      reviewThreadsRequests.push(body);
      const now = new Date().toISOString();
      for (const draft of body.threads ?? []) {
        const comments: ReviewThreadCommentRecord[] = [
          {
            id: nextReviewCommentId++,
            author: "user",
            body: draft.body,
            created_at: now,
            sent_to_agent: false,
          },
          ...(draft.comments ?? []).map((c) => ({
            id: nextReviewCommentId++,
            author: c.author,
            body: c.body,
            created_at: now,
            sent_to_agent: false,
          })),
        ];
        createdReviewThreads.push({
          id: nextReviewThreadId++,
          path: draft.path,
          side: draft.side,
          line: draft.line,
          ...(draft.start_line != null ? { start_line: draft.start_line } : {}),
          commit_sha: draft.commit_sha,
          status: "open",
          hidden: false,
          writes_allowed: true,
          created_at: now,
          updated_at: now,
          comments,
        });
      }
      await fulfillJson(route, { threads: createdReviewThreads });
      return;
    }

    // Edit a persisted comment's body — stateful, mirroring the real
    // POST .../comments/{comment_id}/edit sub-action (never PATCH). Finds
    // the thread by id, finds the comment by comment_id, sets its body
    // and a fixed edited_at, and returns the bare updated thread — the
    // same shape createReviewThreads returns per-thread, matching
    // reviewThreadOutput (NOT wrapped in {threads: [...]}), since the
    // store's editComment does `if (data) upsert(data)`. Matched before
    // any more general review-threads/comments handler so this more
    // specific /comments/{comment_id}/edit route always wins.
    const editCommentMatch = pathname.match(
      /^\/api\/v1\/repos\/local\/[^/]+\/pulls\/\d+\/review-threads\/(\d+)\/comments\/(\d+)\/edit$/,
    );
    if (method === "POST" && editCommentMatch) {
      const threadId = parseInt(editCommentMatch[1]!, 10);
      const commentId = parseInt(editCommentMatch[2]!, 10);
      const thread = createdReviewThreads.find((t) => t.id === threadId);
      const comment = thread?.comments.find((c) => c.id === commentId);
      if (!thread || !comment) {
        await fulfillJson(route, { error: "Not found" }, 404);
        return;
      }
      const body = JSON.parse(
        (await route.request().postData()) ?? "{}",
      ) as { body: string };
      comment.body = body.body;
      comment.edited_at = EDITED_AT_FIXED;
      await fulfillJson(route, thread);
      return;
    }

    // AI threads for local worktree (empty list).
    const aiThreadsMatch = pathname.match(
      /^\/api\/v1\/repos\/local\/[^/]+\/pulls\/\d+\/ai-threads$/,
    );
    if (method === "GET" && aiThreadsMatch) {
      await fulfillJson(route, { threads: [] });
      return;
    }

    // AI sessions endpoint (used by aiStore.start).
    if (method === "GET" && pathname === "/api/v1/ai/sessions") {
      await fulfillJson(route, { sessions: [] });
      return;
    }

    // Worktree session — minimal idle stub so an act-immediately review
    // submit doesn't 404 if anything ever reads session state. Not
    // exercised by the doc-pane submit flow today (only
    // WorktreeConversation's mount calls loadSession, and the doc-review
    // tests never visit the Activity tab that renders it) — mocked
    // defensively so this path is covered regardless.
    const sessionMatch = pathname.match(
      /^\/api\/v1\/repos\/[^/]+\/[^/]+\/pulls\/\d+\/session$/,
    );
    if (method === "GET" && sessionMatch) {
      await fulfillJson(route, {
        session: { id: 0, status: "idle", started_at: "", last_activity_at: "" },
        turns: [],
      });
      return;
    }

    // Patchsets, notes, commits — used by ReviewSurface / DiffView for
    // GitHub-sourced PRs; return empty stubs so no proxy errors surface.
    const patchsetsMatch = pathname.match(
      /^\/api\/v1\/repos\/[^/]+\/[^/]+\/pulls\/\d+\/patchsets$/,
    );
    if (method === "GET" && patchsetsMatch) {
      await fulfillJson(route, { patchsets: [] });
      return;
    }
    const notesMatch = pathname.match(
      /^\/api\/v1\/repos\/[^/]+\/[^/]+\/pulls\/\d+\/notes$/,
    );
    if (method === "GET" && notesMatch) {
      await fulfillJson(route, { notes: [] });
      return;
    }
    const commitsMatch = pathname.match(
      /^\/api\/v1\/repos\/([^/]+)\/[^/]+\/pulls\/\d+\/commits$/,
    );
    if (method === "GET" && commitsMatch) {
      // The local worktree gets one real commit so getCurrentCommitSha()
      // resolves -- the diff view asks the review-threads endpoint to
      // resolve anchors against it -- and so a thread anchored to
      // LOCAL_HEAD_SHA does not read as rebased away. GitHub-sourced PRs
      // keep the empty stub they have always had.
      const commits = commitsMatch[1] === "local"
        ? [{
            sha: LOCAL_HEAD_SHA,
            message: "local head",
            author_name: "Dev",
            authored_at: "2026-06-01T00:00:00Z",
            parents: [],
          }]
        : [];
      await fulfillJson(route, { commits });
      return;
    }

    await fulfillJson(route, { error: `Unhandled ${method} ${pathname}` }, 404);
  });
}
