import { expect, test, type Locator, type Page } from "@playwright/test";

import { getCreatedReviewThreads, getReviewThreadsRequests, mockApi, seedReviewThread } from "./support/mockApi";

// Local worktree fixture constants — must match mockApi.ts.
const LOCAL_OWNER = "local";
const LOCAL_REPO = "myproject";
const LOCAL_ID = 7;

const filesRoute = `/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/files`;
const docRoute = `/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc?path=README.md`;
const diagramRoute = `/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc?path=diagram.md`;
const linksRoute = `/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc?path=links.md`;

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

// Draft a comment on the doc's first H1 block (present in README.md,
// diagram.md, and links.md) via the same add-comment-btn -> gutter
// composer -> Save draft flow the "comment gutter" tests exercise below.
async function seedHeadingDraft(page: Page, text: string): Promise<void> {
  const heading = page.locator(".rmd-body > h1.rmd-block").first();
  await heading.hover();
  await heading.locator(".rmd-add-comment-btn").click();
  const composer = page.locator('[data-gutter-key^="composer:"]');
  await composer.locator("textarea").fill(text);
  await composer.locator("button", { hasText: "Save draft" }).click();
  await expect(composer).toHaveCount(0);
}

test("Docs trigger opens palette listing README.md", async ({ page }) => {
  await page.goto(filesRoute);

  // The "Docs" tab button is only rendered for local-source PRs.
  const docsBtn = page.locator("button.doc-open");
  await expect(docsBtn).toBeVisible();
  await docsBtn.click();

  // Palette dialog opens.
  const palette = page.locator('[role="dialog"][aria-label="Open a doc"]');
  await expect(palette).toBeVisible();

  // README.md appears as a palette option.
  await expect(
    page.locator('[role="option"]').filter({ hasText: "README.md" }),
  ).toBeVisible();
});

test("Docs palette: Ctrl-N / Ctrl-P move the selection", async ({ page }) => {
  await page.goto(filesRoute);
  await page.locator("button.doc-open").click();
  const palette = page.locator('[role="dialog"][aria-label="Open a doc"]');
  await expect(palette).toBeVisible();

  const options = page.locator('[role="option"]');
  await expect(options.first()).toHaveAttribute("aria-selected", "true");

  const input = palette.getByRole("textbox");
  await input.press("Control+n");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(options.first()).toHaveAttribute("aria-selected", "false");

  await input.press("Control+p");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
});

test("picking README.md navigates to doc URL and renders heading", async ({ page }) => {
  await page.goto(filesRoute);

  // Open the palette.
  await page.locator("button.doc-open").click();
  await expect(
    page.locator('[role="dialog"][aria-label="Open a doc"]'),
  ).toBeVisible();

  // Click the README.md row — plain click triggers in-app navigation.
  const row = page.locator('[role="option"]').filter({ hasText: "README.md" });
  await expect(row).toBeVisible();
  await row.locator("a.palette-row-link").click();

  // URL should reflect the doc route.
  await expect(page).toHaveURL(
    new RegExp(`/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc`),
  );
  await expect(page).toHaveURL(/[?&]path=README\.md/);

  // The doc path is shown in the header.
  await expect(page.locator(".doc-path")).toContainText("README.md");

  // The rendered heading "Hello" from "# Hello\n\nsome text here" is visible.
  await expect(page.locator(".rmd-body")).toContainText("Hello");
});

test("renders bold in a bullet whose bold phrase wraps across a source line", async ({ page }) => {
  await page.goto(docRoute);

  // Regression: inline markup that straddles a soft-wrapped source line
  // (a bold phrase leading a wrapped bullet) must render as one <strong>,
  // not as literal asterisks.
  const strong = page.locator(".rmd-body li strong");
  await expect(strong).toHaveCount(1);
  await expect(strong).toHaveText(
    "This leading phrase is bold and it wraps to a second source line",
  );
});

test("palette row exposes a working new-tab href", async ({ page }) => {
  await page.goto(filesRoute);

  await page.locator("button.doc-open").click();
  await expect(
    page.locator('[role="dialog"][aria-label="Open a doc"]'),
  ).toBeVisible();

  const row = page.locator('[role="option"]').filter({ hasText: "README.md" });
  await expect(row).toBeVisible();

  // The new-tab anchor (↗) must have an href pointing to the doc URL.
  const newTabLink = row.locator("a.palette-row-newtab");
  const href = await newTabLink.getAttribute("href");
  expect(href).toBeTruthy();
  expect(href).toContain(`/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc`);
  expect(href).toContain("path=README.md");
  // It must open in a new tab.
  await expect(newTabLink).toHaveAttribute("target", "_blank");
});

test("cold-load: page.goto doc URL renders doc standalone", async ({ page }) => {
  await page.goto(docRoute);

  // DocReviewSurface renders the path and the rendered markdown body.
  await expect(page.locator(".doc-path")).toContainText("README.md");
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  // Back button (← Review) is present.
  await expect(page.locator("button.doc-back")).toBeVisible();
});

test("doc-newtab link on DocReviewSurface has correct href", async ({ page }) => {
  await page.goto(docRoute);

  const newTabLink = page.locator("a.doc-newtab");
  await expect(newTabLink).toBeVisible();
  const href = await newTabLink.getAttribute("href");
  expect(href).toBeTruthy();
  expect(href).toContain(`/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc`);
  expect(href).toContain("path=README.md");
  await expect(newTabLink).toHaveAttribute("target", "_blank");
});

test("back button on DocReviewSurface navigates to /files", async ({ page }) => {
  await page.goto(docRoute);

  await page.locator("button.doc-back").click();
  await expect(page).toHaveURL(new RegExp(`${filesRoute}$`));
});

test("comment gutter: gutter container present and composer opens in gutter on heading block", async ({ page }) => {
  // Clear any leftover draft state from prior runs.
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  await page.goto(docRoute);

  // Wait for the rendered markdown to appear.
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  // Assertion 1: gutter layout mode — the rmd-gutter-col column is present.
  const gutterCol = page.locator(".rmd-gutter-col");
  await expect(gutterCol).toBeVisible();

  // The view root carries the gutter grid class.
  await expect(page.locator(".rmd-view--gutter")).toBeVisible();

  // Assertion 2: clicking the add-comment button on the heading block opens
  // the composer IN THE GUTTER (a data-gutter-key entry), not at the bottom
  // of the document and not inline in the prose.
  //
  // The heading block ("# Hello") is the first .rmd-block child of .rmd-body.
  // The .rmd-add-comment-btn inside it is opacity:0 until hover.
  const headingBlock = page.locator(".rmd-body > h1.rmd-block").first();
  await expect(headingBlock).toBeVisible();

  // Hover to reveal the affordance buttons.
  await headingBlock.hover();

  // The add-comment button becomes clickable after hover.
  const addBtn = headingBlock.locator(".rmd-add-comment-btn");
  await expect(addBtn).toBeVisible();
  await addBtn.click();

  // Composer must appear as a gutter entry (data-gutter-key starting with "composer:").
  const composerEntry = page.locator('[data-gutter-key^="composer:"]');
  await expect(composerEntry).toBeVisible();

  // The composer must NOT be rendered in the prose body (no .rmd-composer-wrap in body).
  await expect(page.locator(".rmd-body .rmd-composer-wrap")).toHaveCount(0);

  // Assertion 3: fill the composer and save; exactly ONE card appears in the gutter.
  const textarea = composerEntry.locator("textarea");
  await expect(textarea).toBeVisible();
  await textarea.fill("Test gutter comment");

  const saveBtn = composerEntry.locator("button", { hasText: "Save draft" });
  await expect(saveBtn).toBeEnabled();
  await saveBtn.click();

  // After save, the composer entry should be gone.
  await expect(composerEntry).toHaveCount(0);

  // Exactly one cards entry should be present in the gutter for the heading block.
  // Cards entries have data-gutter-key starting with "block:".
  const cardEntries = page.locator('[data-gutter-key^="block:"]');
  await expect(cardEntries).toHaveCount(1);

  // Assertion 4: the heading block carries the .rmd-block--commented marker.
  await expect(headingBlock).toHaveClass(/rmd-block--commented/);
});

test("comment gutter: a comment on an abutting block renders exactly one card", async ({ page }) => {
  // The shared README fixture separates blocks with blank lines, so its blocks
  // never abut. Serve, for this test only, a doc whose heading is directly
  // followed by a paragraph with NO blank line between them — the two blocks
  // abut at the boundary line. A comment on the heading used to be stored with
  // the block's exclusive end line (== the paragraph's start line), so it
  // matched BOTH blocks and rendered twice, once under each. It must render
  // exactly once. (page.route added here wins LIFO over the mockApi blob route.)
  await page.route(
    `**/api/v1/repos/${LOCAL_OWNER}/${LOCAL_REPO}/pulls/${LOCAL_ID}/blob*`,
    async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          content: "# Tight heading\nadjacent paragraph\n",
          truncated: false,
        }),
      });
    },
  );
  // Clear any leftover draft state from prior runs.
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Tight heading");

  // Comment on the heading block (which abuts the paragraph) and save.
  await seedHeadingDraft(page, "abutting-block probe");

  // Exactly one gutter card — not duplicated across the two abutting blocks.
  await expect(page.locator('[data-gutter-key^="block:"]')).toHaveCount(1);
});

test("comment gutter: hovering a card highlights its source block", async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  // Create a comment on the heading block.
  const headingBlock = page.locator(".rmd-body > h1.rmd-block").first();
  await headingBlock.hover();
  await headingBlock.locator(".rmd-add-comment-btn").click();
  const composer = page.locator('[data-gutter-key^="composer:"]');
  await composer.locator("textarea").fill("link me");
  await composer.locator("button", { hasText: "Save draft" }).click();

  // The card lives in the gutter; the source block is not highlighted yet.
  const card = page.locator('[data-gutter-key^="block:"]');
  await expect(card).toHaveCount(1);

  // The card aligns with the TOP of its source block, not the bottom: its top
  // is near the block's top (within one block height), not a block-height below.
  const cardBox = await card.boundingBox();
  const blockBox = await headingBlock.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(blockBox).not.toBeNull();
  const topDelta = cardBox!.y - blockBox!.y;
  expect(topDelta).toBeGreaterThan(-8);
  expect(topDelta).toBeLessThan(blockBox!.height);

  await expect(headingBlock).not.toHaveClass(/rmd-block--linked/);

  // Hovering the card highlights the source block.
  await card.hover();
  await expect(headingBlock).toHaveClass(/rmd-block--linked/);

  // The per-card "scroll to source" button is present.
  await expect(card.locator(".comment-gutter__jump")).toHaveCount(1);
});

test("comment gutter: deleting a hovered card's draft clears its block's highlight", async ({ page }) => {
  // Clear any leftover draft state from prior runs.
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");
  await seedHeadingDraft(page, "delete me");

  const headingBlock = page.locator(".rmd-body > h1.rmd-block").first();
  const card = page.locator('[data-gutter-key^="block:"]');
  await card.hover();
  await expect(headingBlock).toHaveClass(/rmd-block--linked/);

  // Delete removes the card from under the pointer, so no mouseleave follows.
  await card.getByRole("button", { name: "Delete pending comment" }).click();
  await expect(card).toHaveCount(0);
  await expect(headingBlock).not.toHaveClass(/rmd-block--linked/);
});

test("doc view: a mermaid code block renders as an embedded SVG diagram", async ({ page }) => {
  await page.goto(diagramRoute);
  await expect(page.locator(".rmd-body")).toContainText("Diagram");

  // The mermaid fenced block renders to an inline SVG (mermaid runs in-browser,
  // lazy-loaded). The raw source <pre> is replaced once the SVG is ready.
  await expect(page.locator(".rmd-mermaid__svg svg")).toBeVisible({ timeout: 10000 });
  await expect(page.locator(".rmd-mermaid__src")).toHaveCount(0);
});

test("doc view: clicking an internal anchor link scrolls to that section", async ({ page }) => {
  await page.goto(linksRoute);
  await expect(page.locator(".rmd-body")).toContainText("Top");

  // The "## Details" heading (id="details") starts below the fold.
  const details = page.locator("#details");
  await expect(details).toHaveCount(1);
  await expect(details).not.toBeInViewport();

  // Clicking the internal link scrolls it into view (no bounce to the top).
  await page.getByRole("link", { name: "jump to details" }).click();
  await expect(details).toBeInViewport();
});

test("doc view: clicking a cross-doc link opens the linked doc in docs mode", async ({ page }) => {
  await page.goto(linksRoute);
  await expect(page.locator(".rmd-body")).toContainText("Top");

  // The cross-doc link's href is rewritten to the doc route (so a modified /
  // middle click opens it in a new tab natively).
  const link = page.getByRole("link", { name: "see the readme" });
  await expect(link).toHaveAttribute("href", /\/doc\?path=README\.md$/);

  // A plain click opens README.md in docs mode via client-side navigation.
  await link.click();
  await expect(page).toHaveURL(/\/doc\?path=README\.md$/);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  // Back returns to the linking doc (history navigation works).
  await page.goBack();
  await expect(page).toHaveURL(/\/doc\?path=links\.md$/);
  await expect(page.locator(".rmd-body")).toContainText("Top");
});

test("doc view: a cross-doc link with a #fragment opens the doc and scrolls to the section", async ({ page }) => {
  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  // The link href carries both the target doc and the fragment.
  const link = page.getByRole("link", { name: "details section" });
  await expect(link).toHaveAttribute("href", /\/doc\?path=links\.md#details$/);

  // Clicking opens links.md AND scrolls to the (below-the-fold) #details section.
  await link.click();
  await expect(page).toHaveURL(/\/doc\?path=links\.md#details$/);
  await expect(page.locator("#details")).toBeInViewport();
});

test("comment gutter: dragging the divider resizes the gutter width (horizontal)", async ({ page }) => {
  // Start from the default width regardless of prior runs.
  await page.addInitScript(() => localStorage.removeItem("rmd-gutter-width"));

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  const gutterCol = page.locator(".rmd-gutter-col");
  await expect(gutterCol).toBeVisible();

  // The divider handle is present and grabbable.
  const divider = page.locator(".rmd-gutter-resize");
  await expect(divider).toBeVisible();

  const before = await gutterCol.boundingBox();
  expect(before).not.toBeNull();

  // Drag the divider left (toward the body) by 120px to widen the gutter.
  // hover() waits for actionability so the pointerdown reliably registers even
  // under parallel load; poll() tolerates the reactive width update settling.
  await divider.hover();
  const handle = await divider.boundingBox();
  expect(handle).not.toBeNull();
  const targetX = handle!.x + handle!.width / 2 - 120;
  const y = handle!.y + Math.min(handle!.height / 2, 60);
  await page.mouse.down();
  await page.mouse.move(targetX, y, { steps: 10 });
  await page.mouse.move(targetX, y); // settle the final position
  await page.mouse.up();

  // The gutter column is meaningfully wider (allow for clamping/rounding).
  await expect
    .poll(async () => (await gutterCol.boundingBox())?.width ?? 0)
    .toBeGreaterThan(before!.width + 80);

  // The chosen width is persisted for next time.
  const stored = await page.evaluate(() => localStorage.getItem("rmd-gutter-width"));
  expect(Number(stored)).toBeGreaterThan(before!.width);
});

test("doc review: save-only submit persists a thread and renders it in the gutter", async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  await seedHeadingDraft(page, "does this still hold?");

  const reviewBtn = page.getByRole("button", { name: /^Review \(\d+\)$/ });
  await expect(reviewBtn).toHaveText("Review (1)");
  await reviewBtn.click();

  const panel = page.locator('[role="dialog"][aria-label="Finish review"]');
  await expect(panel).toBeVisible();

  // "Have Claude apply these changes" — uncheck it so this submit only
  // persists the thread (no agent turn).
  const agentCheckbox = panel.locator(".panel__agent input[type=checkbox]");
  await expect(agentCheckbox).toBeChecked();
  await agentCheckbox.uncheck();
  await panel.getByRole("button", { name: "Create review threads" }).click();

  // The panel closes on a successful submit.
  await expect(panel).toHaveCount(0);

  // The mock persisted exactly one thread, and did not receive a mode
  // (persist-only is the API-level default when `mode` is omitted).
  expect(getCreatedReviewThreads()).toHaveLength(1);
  expect(getReviewThreadsRequests().at(-1)?.mode).toBeUndefined();

  // The draft is gone — no composer, no pending-draft card, and the
  // Review button's count drops back to 0.
  await expect(page.locator('[data-gutter-key^="composer:"]')).toHaveCount(0);
  await expect(page.locator(".pending")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Review \(\d+\)$/ })).toHaveText("Review (0)");

  // The persisted thread now renders as a gutter review-thread card.
  const card = page.locator(".comment-gutter .review-thread");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("does this still hold?");
  await expect(card.locator(".review-thread__badge")).toHaveText("Review");
});

test("doc review: editing a persisted comment updates its body and shows an (edited) marker", async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  // Persist a thread whose root comment is authored by the user, via the
  // same save-only submit flow as the test above.
  await seedHeadingDraft(page, "does this still hold?");
  const reviewBtn = page.getByRole("button", { name: /^Review \(\d+\)$/ });
  await expect(reviewBtn).toHaveText("Review (1)");
  await reviewBtn.click();

  const panel = page.locator('[role="dialog"][aria-label="Finish review"]');
  await expect(panel).toBeVisible();
  await panel.locator(".panel__agent input[type=checkbox]").uncheck();
  await panel.getByRole("button", { name: "Create review threads" }).click();
  await expect(panel).toHaveCount(0);

  const card = page.locator(".comment-gutter .review-thread");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("does this still hold?");

  // Scope to the comment itself — the thread also renders a reply
  // composer below the comment list that shares the `.review-thread__send`
  // / `.review-thread__reply-input` classes with the edit controls.
  const commentEl = card.locator(".review-thread__comment").first();
  await expect(commentEl.locator(".review-thread__edited")).toHaveCount(0);

  // Click Edit on the comment, change its text, and Save.
  await commentEl.locator(".review-thread__edit-btn").click();
  const editBox = commentEl.locator(".review-thread__reply-input");
  await expect(editBox).toHaveValue("does this still hold?");
  await editBox.fill("this no longer holds");

  const saveBtn = commentEl.locator(".review-thread__send");
  await expect(saveBtn).toBeEnabled();
  await saveBtn.click();

  // Edit mode exits, the rendered body reflects the new text, and the
  // (edited) marker is now visible on this comment.
  await expect(commentEl.locator(".review-thread__reply-input")).toHaveCount(0);
  await expect(card).toContainText("this no longer holds");
  await expect(card).not.toContainText("does this still hold?");
  await expect(commentEl.locator(".review-thread__edited")).toBeVisible();
});

test("doc review: apply submit sends act-immediately and still renders the thread", async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  await seedHeadingDraft(page, "please simplify this section");

  await page.getByRole("button", { name: /^Review \(\d+\)$/ }).click();
  const panel = page.locator('[role="dialog"][aria-label="Finish review"]');
  await expect(panel).toBeVisible();

  // Leave "Have Claude apply these changes" checked (the default) and
  // submit via the apply verb.
  const agentCheckbox = panel.locator(".panel__agent input[type=checkbox]");
  await expect(agentCheckbox).toBeChecked();
  await panel.getByRole("button", { name: "Create & apply" }).click();

  await expect(panel).toHaveCount(0);

  // The create-threads POST carried mode: "act-immediately".
  const lastRequest = getReviewThreadsRequests().at(-1);
  expect(lastRequest?.mode).toBe("act-immediately");
  expect(lastRequest?.threads).toHaveLength(1);

  // The thread still renders as a gutter card regardless of the mode.
  const card = page.locator(".comment-gutter .review-thread");
  await expect(card).toHaveCount(1);
  await expect(card).toContainText("please simplify this section");
});

test("doc review: submitting from one doc only sends that doc's comment", async ({ page }) => {
  await page.addInitScript(() => {
    for (const k of Object.keys(localStorage)) {
      if (k.startsWith("diff-draft")) localStorage.removeItem(k);
    }
  });

  // Seed a draft on README.md.
  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");
  await seedHeadingDraft(page, "readme comment");
  await expect(page.getByRole("button", { name: /^Review \(\d+\)$/ })).toHaveText("Review (1)");

  // Switch to diagram.md via the Docs palette (client-side navigation —
  // a second page.goto would re-run the localStorage-clearing init script
  // above and wipe the README draft just seeded) and seed a draft there.
  await page.locator("button.doc-open").click();
  await expect(page.locator('[role="dialog"][aria-label="Open a doc"]')).toBeVisible();
  await page
    .locator('[role="option"]')
    .filter({ hasText: "diagram.md" })
    .locator("a.palette-row-link")
    .click();
  await expect(page).toHaveURL(/[?&]path=diagram\.md$/);
  await expect(page.locator(".rmd-body")).toContainText("Diagram");
  await seedHeadingDraft(page, "diagram comment");
  await expect(page.getByRole("button", { name: /^Review \(\d+\)$/ })).toHaveText("Review (1)");

  // Back to README.md — its Review count is untouched by the other doc's draft.
  await page.locator("button.doc-open").click();
  await expect(page.locator('[role="dialog"][aria-label="Open a doc"]')).toBeVisible();
  await page
    .locator('[role="option"]')
    .filter({ hasText: "README.md" })
    .locator("a.palette-row-link")
    .click();
  await expect(page).toHaveURL(/[?&]path=README\.md$/);
  await expect(page.getByRole("button", { name: /^Review \(\d+\)$/ })).toHaveText("Review (1)");

  // Submit README's review only.
  await page.getByRole("button", { name: /^Review \(\d+\)$/ }).click();
  const panel = page.locator('[role="dialog"][aria-label="Finish review"]');
  await expect(panel).toBeVisible();
  await panel.locator(".panel__agent input[type=checkbox]").uncheck();
  await panel.getByRole("button", { name: "Create review threads" }).click();
  await expect(panel).toHaveCount(0);

  // Exactly one thread was sent, scoped to README.md.
  const lastRequest = getReviewThreadsRequests().at(-1);
  expect(lastRequest?.threads).toHaveLength(1);
  expect(lastRequest?.threads[0]?.path).toBe("README.md");
  expect(lastRequest?.threads[0]?.body).toBe("readme comment");

  // README.md's comment is now a review thread, not a pending draft.
  await expect(page.locator(".comment-gutter .review-thread")).toContainText("readme comment");
  await expect(page.locator(".pending")).toHaveCount(0);

  // diagram.md's pending draft is untouched by the scoped submit.
  await page.locator("button.doc-open").click();
  await expect(page.locator('[role="dialog"][aria-label="Open a doc"]')).toBeVisible();
  await page
    .locator('[role="option"]')
    .filter({ hasText: "diagram.md" })
    .locator("a.palette-row-link")
    .click();
  await expect(page).toHaveURL(/[?&]path=diagram\.md$/);
  await expect(page.getByRole("button", { name: /^Review \(\d+\)$/ })).toHaveText("Review (1)");
  await expect(page.locator(".pending")).toHaveCount(1);
  await expect(page.locator(".comment-gutter .review-thread")).toHaveCount(0);
});

// The working-tree-vs-HEAD diff route the doc pane fetches to compute
// per-line "uncommitted" highlighting. mockApi.ts defaults this route to
// an empty diff (no added lines for any file); each test below overrides
// it via page.route() so its diff expectations are self-contained and
// don't depend on — or leak into — any other test in this spec.
const diffRoute = `**/api/v1/repos/${LOCAL_OWNER}/${LOCAL_REPO}/pulls/${LOCAL_ID}/diff*`;

test("doc view: an uncommitted (working-tree-added) line's anchor is highlighted", async ({ page }) => {
  // Source line 3 of the mocked README.md content ("some text here") is a
  // plain, single-line paragraph outside any list/table, so it renders as
  // exactly one unambiguous .rmd-anchor[data-anchor-line="3"] span.
  await page.route(diffRoute, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        stale: false,
        whitespace_only_count: 0,
        files: [
          {
            path: "README.md",
            hunks: [{ lines: [{ type: "add", new_num: 3 }] }],
          },
        ],
      }),
    });
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  await expect(
    page.locator('.rmd-anchor[data-anchor-line="3"]').first(),
  ).toHaveClass(/rmd-uncommitted/);
});

test("doc view: a fully committed doc has no uncommitted highlight", async ({ page }) => {
  // Explicit no-added-lines diff response for README.md — mirrors the
  // shared mock's default, but scoped here so this test's intent (nothing
  // highlighted when there's nothing uncommitted) is self-contained.
  await page.route(diffRoute, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ stale: false, whitespace_only_count: 0, files: [] }),
    });
  });

  await page.goto(docRoute);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  await expect(page.locator(".rmd-uncommitted")).toHaveCount(0);
});

const outlineRoute = `/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc?path=outline.md`;
const plainRoute = `/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc?path=plain.md`;

async function gotoOutline(page: Page): Promise<void> {
  await page.goto(outlineRoute);
  await expect(page.locator(".rmd-body")).toContainText("Manual");
}

function contentsButton(page: Page) {
  return page.getByRole("button", { name: "Contents", exact: true });
}

test("doc contents: lists headings three levels deep and jumps to a section", async ({ page }) => {
  await gotoOutline(page);
  await contentsButton(page).click();
  const toc = page.getByRole("navigation", { name: "Contents" });
  await expect(toc.getByRole("link", { name: "Manual", exact: true })).toBeVisible();
  // The entry is the heading text alone: no L<n> badge, no hover buttons.
  await expect(toc.getByRole("link", { name: "Install", exact: true })).toHaveText("Install");
  await expect(toc.getByRole("link", { name: "From source", exact: true })).toBeVisible();
  await expect(toc.getByText("Build flags")).toHaveCount(0);

  const chapter = page.locator("#chapter-20");
  await expect(chapter).not.toBeInViewport();
  await toc.getByRole("link", { name: "Chapter 20", exact: true }).click();
  await expect(toc).toHaveCount(0);
  await expect(chapter).toBeInViewport();
  // Like a link to a section, the jump puts the section in the URL.
  await expect(page).toHaveURL(/\/doc\?path=outline\.md#chapter-20$/);
});

test("doc contents: reaches a heading that has no id", async ({ page }) => {
  await gotoOutline(page);
  const heading = page.locator(".rmd-body > h2", { hasText: "Appendix" });
  expect(await heading.getAttribute("id")).toBeNull();
  await expect(heading).not.toBeInViewport();
  await contentsButton(page).click();
  await page.getByRole("navigation", { name: "Contents" }).getByRole("button", { name: "Appendix", exact: true }).click();
  await expect(heading).toBeInViewport();
});

test("doc contents: opening marks the section you're in without moving the doc", async ({ page }) => {
  await gotoOutline(page);
  const scroller = page.locator(".doc-body");
  // Put Chapter 18 at the top of the doc's scroll area, scrolling only that area.
  await scroller.evaluate((el) => {
    const heading = el.querySelector("#chapter-18")!;
    el.scrollTop += heading.getBoundingClientRect().top - el.getBoundingClientRect().top;
  });
  const before = await scroller.evaluate((el) => el.scrollTop);
  expect(before).toBeGreaterThan(0);

  await contentsButton(page).click();
  const current = page.getByRole("navigation", { name: "Contents" }).locator('[aria-current="location"]');
  await expect(current).toHaveText("Chapter 18");
  // The list holds more entries than fit, so this proves it was scrolled to.
  await expect(current).toBeInViewport();
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(before);
});

test("doc contents: Escape closes the list and stays on the doc", async ({ page }) => {
  await gotoOutline(page);
  await contentsButton(page).click();
  const toc = page.getByRole("navigation", { name: "Contents" });
  await expect(toc).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(toc).toHaveCount(0);
  await expect(page).toHaveURL(/\/doc\?path=outline\.md$/);
  await expect(contentsButton(page)).toBeFocused();
});

test("doc contents: the button is disabled for a doc with no headings", async ({ page }) => {
  await page.goto(plainRoute);
  await expect(page.locator(".rmd-body")).toContainText("Just a paragraph");
  await expect(contentsButton(page)).toBeDisabled();
});

test("doc view: an anchor link reaches a section named like a page property", async ({ page }) => {
  await page.goto(linksRoute);
  await expect(page.locator(".rmd-body")).toContainText("Top");
  const title = page.locator(".rmd-body #title");
  await expect(title).toHaveCount(1);
  await expect(title).not.toBeInViewport();
  await page.getByRole("link", { name: "jump to title" }).click();
  await expect(title).toBeInViewport();
});

test("doc contents: after jumping to the last chapter, reopening marks it", async ({ page }) => {
  await gotoOutline(page);
  const toc = page.getByRole("navigation", { name: "Contents" });
  await contentsButton(page).click();
  await toc.getByRole("link", { name: "Chapter 24", exact: true }).click();
  // The doc ends too soon for this heading to reach the top of the view.
  await expect(page.locator("#chapter-24")).toBeInViewport();
  await contentsButton(page).click();
  await expect(toc.locator('[aria-current="location"]')).toHaveText("Chapter 24");
});

test("doc contents: at the top of the doc the title is marked, in the same color as any current entry", async ({ page }) => {
  await gotoOutline(page);
  const toc = page.getByRole("navigation", { name: "Contents" });
  const current = toc.locator('[aria-current="location"]');
  await contentsButton(page).click();
  await expect(current).toHaveText("Manual");
  const titleColor = await current.evaluate((el) => getComputedStyle(el).color);
  await page.keyboard.press("Escape");

  await page.locator(".doc-body").evaluate((el) => {
    const heading = el.querySelector("#chapter-18")!;
    el.scrollTop += heading.getBoundingClientRect().top - el.getBoundingClientRect().top;
  });
  await contentsButton(page).click();
  await expect(current).toHaveText("Chapter 18");
  expect(await current.evaluate((el) => getComputedStyle(el).color)).toBe(titleColor);
});

// Counts the requests for the doc's content (blob) and its working-tree diff,
// so a test can tell whether a step fetched and rendered the doc again.
function countDocFetches(page: Page): { blob: number; diff: number } {
  const counts = { blob: 0, diff: 0 };
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.endsWith("/blob")) counts.blob += 1;
    else if (pathname.endsWith("/diff")) counts.diff += 1;
  });
  return counts;
}

const docPanel = (page: Page) => page.locator(".doc-body");
const docScrollTop = (page: Page) => docPanel(page).evaluate((el) => el.scrollTop);

// How far the doc panel's scroll position is from `top`, for polling.
const distanceFrom = (page: Page, top: number) => async () =>
  Math.abs((await docScrollTop(page)) - top);

// Wait for a smooth scroll to finish: two reads of the position 100ms apart agree.
async function waitForScrollToSettle(page: Page): Promise<void> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await docScrollTop(page);
        const settled = now === last;
        last = now;
        return settled;
      },
      { intervals: [100] },
    )
    .toBe(true);
}

test("doc contents: Back returns to where you were before a jump, and Forward to the section, without reloading the doc", async ({ page }) => {
  const fetches = countDocFetches(page);
  await gotoOutline(page);
  const start = await docPanel(page).evaluate((el) => {
    el.scrollTop = 1500;
    return el.scrollTop;
  });
  expect(start).toBeGreaterThan(0);

  await contentsButton(page).click();
  await page.getByRole("navigation", { name: "Contents" }).getByRole("link", { name: "Chapter 20", exact: true }).click();
  await expect(page).toHaveURL(/outline\.md#chapter-20$/);
  const chapter = page.locator("#chapter-20");
  await expect(chapter).toBeInViewport();
  await waitForScrollToSettle(page);
  const diffs = fetches.diff;

  await page.goBack();
  await expect(page).toHaveURL(/\/doc\?path=outline\.md$/);
  await expect.poll(distanceFrom(page, start)).toBeLessThanOrEqual(1);
  await expect(chapter).not.toBeInViewport();

  await page.goForward();
  await expect(page).toHaveURL(/outline\.md#chapter-20$/);
  await expect(chapter).toBeInViewport();

  expect(fetches.blob).toBe(1);
  expect(fetches.diff).toBe(diffs);
});

test("doc view: a same-doc link goes into the URL, and Back returns to where you were", async ({ page }) => {
  const fetches = countDocFetches(page);
  await page.goto(linksRoute);
  await expect(page.locator(".rmd-body")).toContainText("Top");
  // Scroll the link to the top of the panel, so the click below doesn't
  // need to scroll it into view first.
  const link = page.getByRole("link", { name: "jump to details" });
  await link.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const start = await docScrollTop(page);
  expect(start).toBeGreaterThan(0);

  await link.click();
  await expect(page).toHaveURL(/\/doc\?path=links\.md#details$/);
  const details = page.locator("#details");
  await expect(details).toBeInViewport();
  await waitForScrollToSettle(page);

  await page.goBack();
  await expect(page).toHaveURL(/\/doc\?path=links\.md$/);
  await expect.poll(distanceFrom(page, start)).toBeLessThanOrEqual(1);
  await expect(details).not.toBeInViewport();
  expect(fetches.blob).toBe(1);
});

test("doc view: a link to a section of this doc by file name jumps in place", async ({ page }) => {
  const fetches = countDocFetches(page);
  await page.goto(linksRoute);
  await expect(page.locator(".rmd-body")).toContainText("Top");
  const title = page.locator(".rmd-body #title");
  await expect(title).not.toBeInViewport();
  await page.getByRole("link", { name: "title by filename" }).click();
  await expect(page).toHaveURL(/\/doc\?path=links\.md#title$/);
  await expect(title).toBeInViewport();
  expect(fetches.blob).toBe(1);
});

test("doc view: Back from another doc, then Back again within it, restores where you were", async ({ page }) => {
  await page.goto(linksRoute);
  await expect(page.locator(".rmd-body")).toContainText("Top");
  const link = page.getByRole("link", { name: "jump to details" });
  await link.evaluate((el) => el.scrollIntoView({ block: "start" }));
  const start = await docScrollTop(page);
  expect(start).toBeGreaterThan(0);
  await link.click();
  await expect(page).toHaveURL(/links\.md#details$/);
  await waitForScrollToSettle(page);

  await page.getByRole("link", { name: "see the readme" }).click();
  await expect(page).toHaveURL(/\/doc\?path=README\.md$/);
  await expect(page.locator(".rmd-body")).toContainText("Hello");

  // Back to the other doc: it opens again, at the section in its URL.
  await page.goBack();
  await expect(page).toHaveURL(/\/doc\?path=links\.md#details$/);
  await expect(page.locator("#details")).toBeInViewport();

  // Back again, within that doc: to the spot before the jump.
  await page.goBack();
  await expect(page).toHaveURL(/\/doc\?path=links\.md$/);
  await expect.poll(distanceFrom(page, start)).toBeLessThanOrEqual(1);
});

// The comment you're writing floats: it stays inside the doc panel as you
// scroll, until you save, cancel or send.

const longBlockRoute = `/pulls/${LOCAL_OWNER}/${LOCAL_REPO}/${LOCAL_ID}/doc?path=long-block.md`;
const listBlock = (page: Page) => page.locator(".rmd-body > ul.rmd-block");

async function gotoLongBlock(page: Page): Promise<void> {
  await page.goto(longBlockRoute);
  await expect(page.locator(".rmd-body")).toContainText("Item 120");
}

// Open a new comment on the block, type into it, and wait for the panel to
// settle after the comment box scrolls into view.
async function startComment(page: Page, block: Locator, text: string): Promise<Locator> {
  await block.hover();
  await block.locator(".rmd-add-comment-btn").click();
  const composer = page.locator('[data-gutter-key^="composer:"]');
  await composer.locator("textarea").fill(text);
  await waitForScrollToSettle(page);
  return composer;
}

async function scrollPanel(page: Page, top: number): Promise<void> {
  await docPanel(page).evaluate((el, t) => el.scrollTo({ top: t, behavior: "instant" }), top);
}

// How far the box's top sits below the panel's top edge, and its bottom
// above the panel's bottom edge.
async function gaps(page: Page, box: Locator): Promise<{ top: number; bottom: number }> {
  const panel = (await docPanel(page).boundingBox())!;
  const card = (await box.boundingBox())!;
  return { top: card.y - panel.y, bottom: panel.y + panel.height - (card.y + card.height) };
}

async function expectTopGap(page: Page, box: Locator, gap: number): Promise<void> {
  await expect.poll(async () => Math.abs((await gaps(page, box)).top - gap)).toBeLessThanOrEqual(1);
}

async function expectBottomGap(page: Page, box: Locator, gap: number): Promise<void> {
  await expect.poll(async () => Math.abs((await gaps(page, box)).bottom - gap)).toBeLessThanOrEqual(1);
}

// The box is wholly above the panel: scrolled out of view at its own spot.
async function expectAbovePanel(page: Page, box: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const panel = (await docPanel(page).boundingBox())!;
      const card = (await box.boundingBox())!;
      return card.y + card.height <= panel.y;
    })
    .toBe(true);
}

// The box's offset from the top of the block it comments on.
async function offsetFrom(block: Locator, box: Locator): Promise<number> {
  return (await box.boundingBox())!.y - (await block.boundingBox())!.y;
}

test("doc comments: the comment you're writing stays in view as you scroll down its block, and after you click into the doc", async ({ page }) => {
  await gotoLongBlock(page);
  const list = listBlock(page);
  const composer = await startComment(page, list, "Is this list complete?");
  const offset = await offsetFrom(list, composer);

  await scrollPanel(page, 1500);
  await expectTopGap(page, composer, 8);

  await page.getByText("Item 70", { exact: true }).click();
  await expect(composer.locator("textarea")).not.toBeFocused();
  await expectTopGap(page, composer, 8);

  // Back at the block, the comment sits at its spot again.
  await scrollPanel(page, 0);
  await expect.poll(async () => Math.abs((await offsetFrom(list, composer)) - offset)).toBeLessThanOrEqual(1);
});

test("doc comments: a comment whose block is below the view waits at the bottom edge", async ({ page }) => {
  await gotoLongBlock(page);
  const last = page.locator(".rmd-body > p.rmd-block", { hasText: "The last paragraph." });
  const composer = await startComment(page, last, "A closing note");

  await scrollPanel(page, 0);
  await expectBottomGap(page, composer, 8);
});

test("doc comments: the comment stays in view through a Contents jump", async ({ page }) => {
  await gotoLongBlock(page);
  const composer = await startComment(page, listBlock(page), "Compare with the end");

  await contentsButton(page).click();
  await page.getByRole("navigation", { name: "Contents" }).getByRole("link", { name: "Later", exact: true }).click();
  await waitForScrollToSettle(page);
  await expectTopGap(page, composer, 8);
});

test("doc comments: a comment box taller than the panel keeps its top in view", async ({ page }) => {
  await gotoLongBlock(page);
  const composer = await startComment(page, listBlock(page), "A long comment");
  const box = composer.locator("textarea");
  await box.evaluate((el) => {
    el.style.height = `${el.closest(".doc-body")!.clientHeight + 400}px`;
  });

  await scrollPanel(page, 1500);
  await expectTopGap(page, box, 8);
});

// The box is wholly inside the panel.
async function expectInPanel(page: Page, box: Locator): Promise<void> {
  await expect
    .poll(async () => {
      const g = await gaps(page, box);
      return g.top >= -1 && g.bottom >= -1;
    })
    .toBe(true);
}

test("doc comments: replying to a thread taller than the panel keeps the reply box in view as you type", async ({ page }) => {
  const now = "2026-06-01T00:00:00Z";
  seedReviewThread({
    path: "long-block.md",
    line: 3,
    comments: [
      { id: 900, author: "user", body: "Is this intro enough?", created_at: now, sent_to_agent: true },
      {
        id: 901,
        author: "agent",
        body: "A long answer that wraps across many lines in the gutter. ".repeat(28),
        created_at: now,
        sent_to_agent: false,
      },
    ],
  });
  await gotoLongBlock(page);
  const thread = page.locator('[data-gutter-key^="block:"]');
  const reply = thread.locator(".review-thread__reply .review-thread__reply-input");
  expect((await thread.boundingBox())!.height).toBeGreaterThan((await docPanel(page).boundingBox())!.height);

  await reply.scrollIntoViewIfNeeded();
  await waitForScrollToSettle(page);
  await reply.click();
  await expectInPanel(page, reply);
  const before = await docScrollTop(page);
  await page.keyboard.type("Yes, but");
  await expect(reply).toHaveValue("Yes, but");
  expect(Math.abs((await docScrollTop(page)) - before)).toBeLessThanOrEqual(1);
  await expectInPanel(page, reply);

  // Scrolling on down the doc, the reply box waits at the top edge.
  await scrollPanel(page, 1500);
  await expectTopGap(page, reply, 8);
});

test("doc comments: saving ends the float, and editing the draft floats it again until you cancel", async ({ page }) => {
  await gotoLongBlock(page);
  const composer = await startComment(page, listBlock(page), "First thought");
  await scrollPanel(page, 1500);
  await composer.locator("button", { hasText: "Save draft" }).click();
  await expect(composer).toHaveCount(0);
  // The draft sits at its block's spot, out of view above.
  const draft = page.locator('[data-gutter-key^="block:"]');
  await expectAbovePanel(page, draft);

  await scrollPanel(page, 0);
  await draft.getByRole("button", { name: "Edit pending comment" }).click();
  await scrollPanel(page, 1500);
  await expectTopGap(page, draft, 8);
  await page.getByText("Item 70", { exact: true }).click();
  await expectTopGap(page, draft, 8);

  await draft.getByRole("button", { name: "Cancel", exact: true }).click();
  await expectAbovePanel(page, draft);
});

test("doc comments: clicking inside a floating thread, on its text or Edit, keeps it floating", async ({ page }) => {
  seedReviewThread({ path: "long-block.md", line: 10 });
  await gotoLongBlock(page);
  const thread = page.locator('[data-gutter-key^="block:"]');
  await thread.locator(".review-thread__reply .review-thread__reply-input").click();
  await scrollPanel(page, 1500);
  await expectTopGap(page, thread, 8);

  // Text takes no focus, so the click leaves the cursor on nothing.
  await thread.getByText("seeded thread 1").click();
  await expectTopGap(page, thread, 8);

  // Edit goes away as the edit box replaces it.
  await thread.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(thread.locator(".review-thread__edit textarea")).toBeVisible();
  await expectTopGap(page, thread, 8);
});

test("doc comments: a block's buttons beside a floating comment still take clicks", async ({ page }) => {
  await gotoOutline(page);
  const intro = page.locator(".rmd-body > p.rmd-block", { hasText: "Intro." });
  const composer = await startComment(page, intro, "About the intro");
  const before = await composer.getAttribute("data-gutter-key");
  await scrollPanel(page, 1200);
  await expectTopGap(page, composer, 8);

  // The blocks' buttons reach into the gutter, so one beside the floating
  // comment sits under its wrapper.
  const beside = await page.evaluate(() => {
    const card = document.querySelector('[data-gutter-key^="composer:"]')!.getBoundingClientRect();
    return Array.from(document.querySelectorAll(".rmd-body > .rmd-block")).findIndex((block) => {
      const add = block.querySelector(".rmd-add-comment-btn")?.getBoundingClientRect();
      return !!add && add.top > card.top && add.bottom < card.bottom && add.left + add.width / 2 > card.left;
    });
  });
  expect(beside).toBeGreaterThanOrEqual(0);
  const block = page.locator(".rmd-body > .rmd-block").nth(beside);
  await block.hover();
  // A plain mouse click where the button is: Playwright's own click would
  // scroll the button out from under the comment first.
  const add = (await block.locator(".rmd-add-comment-btn").boundingBox())!;
  await page.mouse.click(add.x + add.width / 2, add.y + add.height / 2);
  await expect(page.locator('[data-gutter-key^="composer:"]')).not.toHaveAttribute("data-gutter-key", before!);
});
