<script lang="ts" module>
  import type { DraftComment } from "../../stores/diff.svelte.js";
  import type { PublishedReviewComment } from "../../stores/detail.svelte.js";
  import type { AIThread } from "../../stores/ai.svelte.js";
  import type { ReviewThread } from "../../stores/reviewThreads.svelte.js";

  export type CardSpec =
    | { kind: "draft"; key: string; comment: DraftComment }
    | { kind: "published"; key: string; comment: PublishedReviewComment }
    | { kind: "ai"; key: string; thread: AIThread }
    | { kind: "review-thread"; key: string; thread: ReviewThread };

  interface Anchor {
    line: number;
    side: "LEFT" | "RIGHT";
    startLine?: number;
  }

  // GutterEntry is a discriminated union:
  //   "cards"        — a stacked block of review cards (drafts, published, AI threads)
  //   "composer-diff"— a DiffComposer rendered at the given offset
  //   "composer-ask" — an AIAskComposer rendered at the given offset
  export type GutterEntry =
    | { kind: "cards"; key: string; desiredTop: number; cards: CardSpec[] }
    | {
        kind: "composer-diff";
        key: string;
        desiredTop: number;
        anchor: Anchor;
        onsave: (body: string) => void;
        oncancel: () => void;
      }
    | {
        kind: "composer-ask";
        key: string;
        desiredTop: number;
        anchor: Anchor;
        error: string | null;
        submitting: boolean;
        onsubmit: (question: string) => void;
        oncancel: () => void;
      };
</script>

<script lang="ts">
  import { resolveStack } from "./gutterStack.js";
  import { floatInsets, scrollContainerOf, trackFloatingEntry } from "./gutterFloat.js";
  import AIThreadCard from "./AIThreadCard.svelte";
  import ReviewCommentCard from "./ReviewCommentCard.svelte";
  import PendingCommentCard from "./PendingCommentCard.svelte";
  import ReviewThreadCard from "./ReviewThreadCard.svelte";
  import DiffComposer from "./DiffComposer.svelte";
  import AIAskComposer from "./AIAskComposer.svelte";

  interface Props {
    entries: GutterEntry[];
    repoOwner: string;
    repoName: string;
    currentHeadSha: string;
    // Key of the entry to highlight (hover cross-link with its source block).
    highlightedKey: string | null;
    // Report hover enter/leave so the parent can highlight the source block.
    onhighlight: (key: string | null) => void;
    // Jump to a card's source block (the per-card "scroll to source" button).
    onactivate: (key: string) => void;
    ondelete: (id: string) => void;
  }

  const {
    entries,
    repoOwner,
    repoName,
    currentHeadSha,
    highlightedKey,
    onhighlight,
    onactivate,
    ondelete,
  }: Props = $props();

  // Resolved top offsets, one per entry (index-aligned). The effect sets these
  // before visibility is revealed, so wrappers are never painted at incorrect
  // positions. Start empty; the effect fills them on first run.
  let resolvedTops = $state<number[]>([]);

  // Bound wrapper elements, index-aligned with entries.
  let wrapperEls = $state<(HTMLElement | undefined)[]>([]);

  // The gutter container; hover cross-linking is delegated to it (below) rather
  // than attaching per-entry markup handlers, which keeps the entry divs free
  // of static-interaction a11y handlers.
  let gutterEl: HTMLElement | undefined = $state();

  // Track visibility: false until the first resolveStack pass completes so
  // wrappers are never painted at incorrect positions.
  let visible = $state(false);

  // Re-run resolveStack whenever entries or measured heights change.
  $effect(() => {
    // Iterate entries inside the effect so Svelte tracks it as a reactive dep.
    const items = entries.map((e, i) => {
      const el = wrapperEls[i];
      const height = el ? el.offsetHeight : 0;
      return { desiredTop: e.desiredTop, height };
    });
    resolvedTops = resolveStack(items, 8);
    visible = true;
  });

  // Hover cross-link: delegate mouseover/mouseleave on the container so the
  // parent can highlight the source block of whichever cards entry is hovered.
  // onhighlight is read only inside the listeners (at call time), so this effect
  // tracks gutterEl alone and attaches once. Composer entries are ignored.
  $effect(() => {
    const el = gutterEl;
    if (!el) return;
    const over = (ev: Event) => {
      const entry = (ev.target as HTMLElement).closest<HTMLElement>(
        ".comment-gutter__entry[data-gutter-key]",
      );
      const key = entry?.dataset.gutterKey ?? null;
      onhighlight(key && key.startsWith("block:") ? key : null);
    };
    const leave = () => onhighlight(null);
    el.addEventListener("mouseover", over);
    el.addEventListener("mouseleave", leave);
    return () => {
      el.removeEventListener("mouseover", over);
      el.removeEventListener("mouseleave", leave);
    };
  });

  // The entry you're writing in floats, staying inside the doc panel as you
  // scroll so you can read the doc while you write. gutterFloat decides which
  // entry that is. It leaves its absolute spot for the normal flow, after a
  // spacer as tall as that spot, and position: sticky keeps it in view.
  let floating = $state.raw<{ key: string; box: HTMLTextAreaElement } | null>(null);
  const floatingKey = $derived(floating?.key ?? null);
  $effect(() => {
    const el = gutterEl;
    if (!el) return;
    // The change can come from a blur that Chrome fires while Svelte is
    // removing the focused element, as when Cancel closes an edit. Svelte
    // drops a state write made during its own update, so write afterwards.
    const tracker = trackFloatingEntry(el, (key, box) =>
      queueMicrotask(() => (floating = key !== null && box !== null ? { key, box } : null)),
    );
    return () => tracker.destroy();
  });

  // Where the floating entry sticks (see floatInsets), kept current as the
  // entry, its text box and the doc panel change size.
  $effect(() => {
    const f = floating;
    const wrapper = f?.box.closest<HTMLElement>(".comment-gutter__entry");
    const panel = wrapper ? scrollContainerOf(wrapper) : null;
    if (!f || !wrapper || !panel) return;
    const place = () => {
      const w = wrapper.getBoundingClientRect();
      const b = f.box.getBoundingClientRect();
      const insets = floatInsets({
        entryHeight: w.height,
        boxTop: b.top - w.top,
        boxBottom: b.bottom - w.top,
        panelHeight: panel.clientHeight,
      });
      wrapper.style.setProperty("--float-top", `${insets.top}px`);
      wrapper.style.setProperty("--float-bottom", `${insets.bottom}px`);
    };
    place();
    // jsdom has no ResizeObserver.
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    for (const el of [wrapper, f.box, panel]) sizes?.observe(el);
    return () => {
      sizes?.disconnect();
      wrapper.style.removeProperty("--float-top");
      wrapper.style.removeProperty("--float-bottom");
    };
  });

  // The floating entry's spot, which the spacer holds, or null when none floats.
  const floatTop = $derived.by(() => {
    const i = entries.findIndex((e) => e.key === floatingKey);
    return i < 0 ? null : (resolvedTops[i] ?? entries[i]!.desiredTop);
  });
</script>

<div class="comment-gutter" bind:this={gutterEl}>
  {#if floatTop !== null}
    <!-- A spacer, not a top margin, because browsers may refuse to move a
         sticky box into its own margin. -->
    <div class="comment-gutter__float-spacer" style:height="{floatTop}px"></div>
  {/if}
  {#each entries as e, i (e.key)}
    {@const floating = e.key === floatingKey}
    <div
      class="comment-gutter__entry"
      class:comment-gutter__entry--hidden={!visible}
      class:comment-gutter__entry--linked={e.kind === "cards" && e.key === highlightedKey}
      class:comment-gutter__entry--floating={floating}
      data-gutter-key={e.key}
      data-gutter-kind={e.kind}
      style:top={floating ? null : `${resolvedTops[i] ?? e.desiredTop}px`}
      bind:this={wrapperEls[i]}
    >
      {#if e.kind === "composer-diff"}
        <DiffComposer anchor={e.anchor} onsave={e.onsave} oncancel={e.oncancel} />
      {:else if e.kind === "composer-ask"}
        <AIAskComposer
          anchor={e.anchor}
          error={e.error}
          submitting={e.submitting}
          onsubmit={e.onsubmit}
          oncancel={e.oncancel}
        />
      {:else}
        <button
          class="comment-gutter__jump"
          title="Scroll to the commented text"
          aria-label="Scroll to the commented text"
          onclick={() => onactivate(e.key)}>⤴</button>
        {#each e.cards as spec (spec.key)}
          {#if spec.kind === "ai"}
            <AIThreadCard thread={spec.thread} {repoOwner} repoName={repoName} />
          {:else if spec.kind === "published"}
            <ReviewCommentCard
              comment={spec.comment}
              {repoOwner}
              repoName={repoName}
              {currentHeadSha}
            />
          {:else if spec.kind === "review-thread"}
            <ReviewThreadCard thread={spec.thread} variant="gutter" />
          {:else}
            <PendingCommentCard
              comment={spec.comment}
              {currentHeadSha}
              ondelete={() => ondelete(spec.comment.id)}
            />
          {/if}
        {/each}
      {/if}
    </div>
  {/each}
</div>

<style>
  /* Fills the gutter column. A floating entry is sticky, and a sticky box
     can't leave its parent, so this box must span the doc's full height. */
  .comment-gutter {
    position: absolute;
    inset: 0;
  }

  /* flow-root keeps a card's margins inside its wrapper whether the wrapper
     is absolute or, while floating, in the normal flow. */
  .comment-gutter__entry {
    position: absolute;
    left: 0;
    right: 0;
    display: flow-root;
  }

  /* The entry you're writing in: held inside the doc panel's top and bottom
     edges while its spot is out of view (the insets come from floatInsets),
     and drawn over the cards it passes. drop-shadow follows the cards rather
     than the wrapper, which includes their side margins. */
  .comment-gutter__entry--floating {
    position: sticky;
    top: var(--float-top, 8px);
    bottom: var(--float-bottom, 8px);
    left: auto;
    right: auto;
    z-index: 4;
    filter: drop-shadow(0 4px 12px color-mix(in srgb, #000 30%, transparent));
    /* The wrapper spans the gutter, but its cards keep a wide left margin,
       and the buttons of the blocks beside it reach into the gutter. Raised
       over them, the empty wrapper would take their clicks. */
    pointer-events: none;
  }
  .comment-gutter__entry--floating > :global(*) {
    pointer-events: auto;
  }

  .comment-gutter__entry--hidden {
    visibility: hidden;
  }

  /* Cross-link highlight: the card whose source block is hovered (or vice
     versa) gets a neutral ring matching the block's tint. */
  .comment-gutter__entry--linked {
    outline: 2px solid color-mix(in srgb, var(--text-muted) 45%, transparent);
    outline-offset: 2px;
    border-radius: 6px;
  }

  /* Per-card "scroll to source" button — revealed on entry hover/focus. */
  .comment-gutter__jump {
    position: absolute;
    top: -8px;
    right: -2px;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 20px;
    height: 20px;
    padding: 0;
    font-size: 12px;
    line-height: 1;
    color: var(--text-muted);
    background: var(--bg-inset);
    border: 1px solid var(--diff-border);
    border-radius: 4px;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.1s ease;
  }
  .comment-gutter__entry:hover .comment-gutter__jump,
  .comment-gutter__jump:focus-visible {
    opacity: 1;
  }
  .comment-gutter__jump:hover {
    color: var(--text);
    border-color: var(--text-muted);
  }
</style>
