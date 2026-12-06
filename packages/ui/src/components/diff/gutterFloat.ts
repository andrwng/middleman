// Which gutter entry floats: the one you're writing in. CommentGutter keeps
// the floating entry inside the doc panel as you scroll, so you can read the
// doc while you write.
//
// The cards with text boxes are shared with the diff view, so the rule here
// reads only focus and the boxes themselves, not the cards' own state.

const ENTRY = ".comment-gutter__entry[data-gutter-key]";

export interface FloatTracker {
  destroy(): void;
}

// Reports through onchange the key of the entry that floats, or null once
// none does. An entry starts floating when the cursor moves into one of its
// text boxes, replacing any other. It keeps floating while the cursor is
// anywhere in it or the box holds text. A new comment or Ask Claude question
// (any entry not of kind "cards") floats for as long as it's open. It stops
// when the box goes away, as when you save, cancel or close an edit.
export function trackFloatingEntry(
  gutter: HTMLElement,
  onchange: (key: string | null) => void,
): FloatTracker {
  let entry: HTMLElement | null = null;
  let box: HTMLTextAreaElement | null = null;
  const listening = new AbortController();

  function float(nextEntry: HTMLElement | null, nextBox: HTMLTextAreaElement | null): void {
    const before = entry?.dataset.gutterKey ?? null;
    entry = nextEntry;
    box = nextBox;
    const after = entry?.dataset.gutterKey ?? null;
    if (after !== before) onchange(after);
  }

  // Floats the entry holding `target` if it's a text box in this gutter.
  function startAt(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLTextAreaElement) || !gutter.contains(target)) return false;
    const owner = target.closest<HTMLElement>(ENTRY);
    if (!owner) return false;
    float(owner, target);
    return true;
  }

  // Whether the floating entry stays afloat, with the cursor now on
  // `focused`, or on nothing.
  function settle(focused: Node | null): void {
    if (!entry || !box) return;
    if (!gutter.contains(entry) || !entry.contains(box)) return float(null, null);
    if (focused !== null && entry.contains(focused)) return;
    if (box.value.trim() !== "") return;
    if (entry.dataset.gutterKind !== "cards") return;
    float(null, null);
  }

  document.addEventListener(
    "focusin",
    (e) => {
      if (!startAt(e.target)) settle(e.target instanceof Node ? e.target : null);
    },
    { signal: listening.signal },
  );
  // relatedTarget is where the cursor is going: null when you click on
  // something that takes no focus, such as the doc's text.
  document.addEventListener(
    "focusout",
    (e) => settle(e.relatedTarget instanceof Node ? e.relatedTarget : null),
    { signal: listening.signal },
  );
  // A box can go away with no focus event, as when Save closes an edit.
  const watch = new MutationObserver(() => settle(document.activeElement));
  watch.observe(gutter, { childList: true, subtree: true });
  startAt(document.activeElement);

  return {
    destroy() {
      listening.abort();
      watch.disconnect();
    },
  };
}
