<script lang="ts">
  import { htmlDocSrcdoc } from "./htmlDoc.js";
  import { WORKING_TREE_SENTINEL } from "../../utils/worktreeSentinel.js";

  // Docs mode's view of an HTML doc: the page itself, live, in a frame
  // that fills the panel and scrolls on its own.
  //
  // The frame's sandbox allows scripts and nothing else, so the page runs
  // as if it came from another site. It can't touch middleman's page or
  // storage, the browser hides the API's responses from it, and the server
  // rejects its writes as cross-site. Never add allow-same-origin: the
  // page's scripts would then run as middleman, whose API comments on and
  // merges PRs.
  interface Props {
    owner: string;
    name: string;
    number: number;
    path: string;
  }
  const { owner, name, number, path }: Props = $props();

  let html = $state<string | null>(null);
  let error = $state<string | null>(null);
  let truncated = $state(false);

  // The file's text, from the blob endpoint at the working tree, as the
  // markdown view fetches it.
  $effect(() => {
    const url =
      `/api/v1/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}` +
      `/pulls/${number}/blob` +
      `?path=${encodeURIComponent(path)}&sha=${encodeURIComponent(WORKING_TREE_SENTINEL)}`;
    let cancelled = false;
    html = null;
    error = null;
    truncated = false;
    void (async () => {
      try {
        const res = await fetch(url);
        if (cancelled) return;
        if (!res.ok) {
          error = `Fetch blob: ${res.status} ${res.statusText}`;
          return;
        }
        const data = (await res.json()) as { content: string; truncated: boolean };
        if (cancelled) return;
        if (data.truncated) truncated = true;
        else html = data.content;
      } catch (e) {
        if (!cancelled) error = e instanceof Error ? e.message : String(e);
      }
    })();
    return () => {
      cancelled = true;
    };
  });
</script>

<div class="html-doc">
  {#if error}
    <div class="html-doc__state html-doc__state--error">{error}</div>
  {:else if truncated}
    <div class="html-doc__state html-doc__state--error">File too large to render inline.</div>
  {:else if html === null}
    <div class="html-doc__state">Loading…</div>
  {:else}
    <iframe
      class="html-doc__frame"
      title={path}
      sandbox="allow-scripts"
      srcdoc={htmlDocSrcdoc(html)}
    ></iframe>
  {/if}
</div>

<style>
  .html-doc {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 0;
  }

  .html-doc__frame {
    flex: 1;
    min-height: 0;
    width: 100%;
    border: 0;
    /* The browser's default page color in middleman's color scheme: white
       in the light theme, dark in the dark one. A browser tab shows that
       behind a page that sets no background. A fixed white would leave a
       dark-scheme page that sets none as light text on white. */
    background: Canvas;
  }

  .html-doc__state {
    padding: 10px;
    color: var(--text-muted);
    font-size: 12px;
    font-style: italic;
  }

  .html-doc__state--error {
    color: var(--accent-red);
  }
</style>
