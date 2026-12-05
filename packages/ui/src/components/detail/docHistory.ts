// docHistory.ts
// Docs mode's jumps within a doc, kept as history entries. Like a link to a
// section, a jump puts the section in the URL and adds an entry, and every
// entry remembers where the doc was scrolled. Browsers restore only the
// page's own scroll position on Back and Forward, and the doc scrolls in a
// panel of its own, so this restores the panel's position itself.

// The history.state key that holds an entry's scroll position.
export const SCROLL_STATE_KEY = "docScrollTop";

// How long after scrolling stops the position is saved. Saving on every
// scroll event would run into browsers' limits on history calls.
export const SAVE_DELAY_MS = 150;

export interface DocHistory {
  // Call just before a jump scrolls. Saves where you are into the current
  // entry, then adds an entry for the section. An empty id, for a heading
  // with no id, adds an entry with no section in the URL.
  recordJump(id: string): void;
  // Stop saving and restoring.
  destroy(): void;
}

export function createDocHistory(scroller: HTMLElement): DocHistory {
  // The doc's URL without a fragment. An entry with any other URL belongs to
  // another page, which replaces this view.
  const docUrl = currentUrl();
  const listening = new AbortController();
  let saveTimer: ReturnType<typeof setTimeout> | undefined;

  const onThisDoc = (): boolean => currentUrl() === docUrl;

  // Save the position the doc is at now into the entry that is current now,
  // keeping whatever else the entry's state holds. Reading both when the
  // save runs, rather than when it was scheduled, means a save still pending
  // when Back or Forward lands records where that step left the doc.
  function save(): void {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    if (!onThisDoc()) return;
    try {
      history.replaceState({ ...stateRecord(), [SCROLL_STATE_KEY]: scroller.scrollTop }, "");
    } catch {
      // A browser can refuse history calls made too often. The entry then
      // falls back to its section.
    }
  }

  function onScroll(): void {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(save, SAVE_DELAY_MS);
  }

  function onPopstate(): void {
    if (!onThisDoc()) return;
    const saved = stateRecord()[SCROLL_STATE_KEY];
    if (typeof saved === "number") {
      scroller.scrollTop = saved;
      return;
    }
    sectionFor(location.hash)?.scrollIntoView({ block: "start" });
  }

  function sectionFor(hash: string): Element | null {
    if (hash.length < 2) return null;
    let id: string;
    try {
      id = decodeURIComponent(hash.slice(1));
    } catch {
      return null;
    }
    return scroller.querySelector(`[id="${id.replace(/["\\]/g, "\\$&")}"]`);
  }

  scroller.addEventListener("scroll", onScroll, { passive: true, signal: listening.signal });
  window.addEventListener("popstate", onPopstate, { signal: listening.signal });

  return {
    recordJump(id: string): void {
      save();
      try {
        history.pushState(null, "", docUrl + (id ? `#${encodeURIComponent(id)}` : ""));
      } catch {
        // As above: the jump still happens, without an entry of its own.
      }
    },
    destroy(): void {
      clearTimeout(saveTimer);
      listening.abort();
    },
  };
}

function currentUrl(): string {
  return location.pathname + location.search;
}

// The current entry's state as a record, or an empty one when it holds
// nothing or something that isn't an object.
function stateRecord(): Record<string, unknown> {
  const state: unknown = history.state;
  return state !== null && typeof state === "object" ? (state as Record<string, unknown>) : {};
}
