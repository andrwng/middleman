<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    buildOutline,
    currentEntryIndex,
    readHeadings,
    type OutlineEntry,
  } from "../diff/docOutline";

  // Docs mode's Contents button: a popover listing the open doc's sections,
  // each one a jump to its heading. The list is built the first time the
  // popover opens and kept from then on. The host remounts this component
  // when the doc renders again, which starts a fresh list.

  interface Props {
    // The rendered doc body, or null until the doc renders.
    body: HTMLElement | null;
    // The doc's scroll container. Its top edge decides the section you're in.
    scroller: HTMLElement | null;
    // Called with the entry's id ("" for a heading with no id) just before a
    // jump scrolls, so the host can record the jump in history.
    onjump: (id: string) => void;
  }
  const { body, scroller, onjump }: Props = $props();

  let open = $state(false);
  let entries = $state.raw<OutlineEntry[] | null>(null);
  // Index into entries of the section you're in, or -1.
  let current = $state(-1);
  let rootEl = $state<HTMLDivElement>();
  let buttonEl = $state<HTMLButtonElement>();
  let listEl = $state<HTMLUListElement>();

  const enabled = $derived(body !== null && readHeadings(body).length > 0);

  // The entry the last jump went to, or -1. Until the doc is scrolled, that
  // entry is the section you're in while its heading is in view: near the
  // doc's end a heading can't reach the top, and the position alone would
  // point at the section above it.
  let jumpedTo = -1;
  let forgetJump: AbortController | null = null;

  function rememberJump(index: number): void {
    forgetJump?.abort();
    jumpedTo = index;
    const watch = new AbortController();
    forgetJump = watch;
    const forget = (event: Event): void => {
      // Reopening Contents from the keyboard isn't scrolling the doc.
      if (event.type === "keydown" && rootEl?.contains(event.target as Node)) return;
      jumpedTo = -1;
      watch.abort();
    };
    scroller?.addEventListener("wheel", forget, { passive: true, signal: watch.signal });
    scroller?.addEventListener("touchmove", forget, { passive: true, signal: watch.signal });
    document.addEventListener("keydown", forget, { signal: watch.signal });
    // Back and Forward move the doc too.
    window.addEventListener("popstate", forget, { signal: watch.signal });
  }

  onDestroy(() => forgetJump?.abort());

  function inView(el: HTMLElement): boolean {
    if (!scroller) return false;
    const view = scroller.getBoundingClientRect();
    const rect = el.getBoundingClientRect();
    return rect.bottom > view.top && rect.top < view.bottom;
  }

  function show(): void {
    if (!body) return;
    const list = (entries ??= buildOutline(readHeadings(body)));
    const jumped = list[jumpedTo];
    if (jumped && inView(jumped.el)) {
      current = jumpedTo;
    } else {
      current = currentEntryIndex(
        list.map((e) => e.el.getBoundingClientRect().top),
        scroller?.getBoundingClientRect().top ?? 0,
      );
      // Above every heading: at the very start of a doc that opens with a
      // heading, padding and margins keep it below the top of the view, yet
      // its section is the one you're in. A preamble means you're in none.
      if (current === -1 && list[0] && startsDoc(body, list[0].el)) current = 0;
    }
    open = true;
  }

  // Whether no text comes before the heading, so its section starts the doc.
  function startsDoc(root: HTMLElement, heading: HTMLElement): boolean {
    const before = document.createRange();
    before.setStart(root, 0);
    before.setEndBefore(heading);
    return before.toString().trim() === "";
  }

  // Close from inside the popover, after a jump or an Escape. Focus goes back
  // to the button without scrolling, so the doc stays where it is.
  function close(): void {
    open = false;
    buttonEl?.focus({ preventScroll: true });
  }

  function jump(event: MouseEvent, entry: OutlineEntry, index: number): void {
    // A modified click on a link opens the section in a new tab instead.
    const modified =
      event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (entry.id && modified) return;
    event.preventDefault();
    close();
    rememberJump(index);
    onjump(entry.id);
    entry.el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  $effect(() => {
    if (!open) return;

    function onMousedown(event: MouseEvent): void {
      if (rootEl?.contains(event.target as Node)) return;
      open = false;
    }

    // Claim the Escape: App sends any unclaimed one back to the PR list,
    // which would leave the doc and drop an unsaved comment.
    function onKeydown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
    }

    document.addEventListener("mousedown", onMousedown);
    document.addEventListener("keydown", onKeydown);
    return () => {
      document.removeEventListener("mousedown", onMousedown);
      document.removeEventListener("keydown", onKeydown);
    };
  });

  // When the list is taller than the popover, scroll it to the current entry.
  // Only the list scrolls: scrollIntoView would also move the doc behind it.
  $effect(() => {
    if (!open || !listEl) return;
    const item = listEl.querySelector<HTMLElement>('[aria-current="location"]');
    if (!item) return;
    const view = listEl.getBoundingClientRect();
    const rect = item.getBoundingClientRect();
    if (rect.top < view.top || rect.bottom > view.bottom) {
      listEl.scrollTop += rect.top - view.top - (listEl.clientHeight - rect.height) / 2;
    }
  });
</script>

<div class="doc-contents" bind:this={rootEl}>
  <button
    bind:this={buttonEl}
    type="button"
    class="doc-contents-btn"
    aria-expanded={open}
    disabled={!enabled}
    title={enabled ? "Jump to a section" : "No headings in this doc"}
    onclick={() => (open ? (open = false) : show())}
  >
    Contents
  </button>
  {#if open && entries}
    <nav class="doc-contents-popover" aria-label="Contents">
      <ul bind:this={listEl}>
        {#each entries as entry, i (i)}
          <li data-level={entry.level}>
            {#if entry.id}
              <a
                class="toc-entry"
                class:toc-entry--current={i === current}
                href="#{entry.id}"
                aria-current={i === current ? "location" : undefined}
                onclick={(e) => jump(e, entry, i)}
              >
                {entry.text}
              </a>
            {:else}
              <button
                type="button"
                class="toc-entry"
                class:toc-entry--current={i === current}
                aria-current={i === current ? "location" : undefined}
                onclick={(e) => jump(e, entry, i)}
              >
                {entry.text}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    </nav>
  {/if}
</div>

<style>
  .doc-contents {
    position: relative;
    flex-shrink: 0;
  }

  .doc-contents-btn {
    font-size: 12px;
    color: var(--text-secondary);
    padding: 2px 6px;
    border-radius: var(--radius-sm);
    transition: color 0.1s, background 0.1s;
  }

  .doc-contents-btn:hover:not(:disabled),
  .doc-contents-btn[aria-expanded="true"] {
    color: var(--text-primary);
    background: var(--bg-surface-hover);
  }

  .doc-contents-btn:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }

  /* max-content: an absolutely positioned box otherwise shrinks to the
     button's width. z-index 20: above the doc's gutter and composer layers,
     which go up to 10, and below the review panel at 50. */
  .doc-contents-popover {
    position: absolute;
    top: calc(100% + 6px);
    right: 0;
    z-index: 20;
    width: max-content;
    min-width: 200px;
    max-width: min(420px, calc(100vw - 32px));
    border: 1px solid var(--border-default);
    border-radius: var(--radius-md, 6px);
    background: var(--bg-surface);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.18);
  }

  .doc-contents-popover ul {
    list-style: none;
    margin: 0;
    padding: 4px 0;
    max-height: min(480px, 60vh);
    overflow-y: auto;
  }

  .toc-entry {
    display: block;
    width: 100%;
    padding: 3px 12px;
    font-size: 12px;
    line-height: 1.4;
    text-align: left;
    color: var(--text-secondary);
    text-decoration: none;
  }

  li[data-level="0"] .toc-entry {
    font-weight: 600;
    color: var(--text-primary);
  }

  li[data-level="1"] .toc-entry {
    padding-left: 26px;
  }

  li[data-level="2"] .toc-entry {
    padding-left: 40px;
  }

  .toc-entry:hover {
    color: var(--text-primary);
    background: var(--bg-surface-hover);
    text-decoration: none;
  }

  /* As specific as the per-level rules above, and later, so it wins at
     every level. */
  li[data-level] .toc-entry--current {
    color: var(--accent-blue);
    box-shadow: inset 2px 0 0 var(--accent-blue);
  }
</style>
