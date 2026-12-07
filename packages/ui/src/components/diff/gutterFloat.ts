// Which gutter entry floats: the one you're writing in. CommentGutter keeps
// the floating entry inside the doc panel as you scroll, so you can read the
// doc while you write.
//
// The cards with text boxes are shared with the diff view, so the rule here
// reads only focus and the boxes themselves, not the cards' own state.

const ENTRY = ".comment-gutter__entry[data-gutter-key]";

// How far inside the doc panel's edges a floating entry is held, in px.
export const FLOAT_GAP = 8;

export interface FloatTracker {
  destroy(): void;
}

// Reports through onchange the key of the entry that floats and the text box
// you're writing in, or nulls once none floats. An entry starts floating when
// the cursor moves into one of its text boxes, replacing any other. It keeps
// floating while the cursor is anywhere in it or the box holds text. A new
// comment or Ask Claude question (any entry not of kind "cards") floats for as
// long as it's open. It stops when the box goes away, as when you save,
// cancel or close an edit.
export function trackFloatingEntry(
  gutter: HTMLElement,
  onchange: (key: string | null, box: HTMLTextAreaElement | null) => void,
): FloatTracker {
  let entry: HTMLElement | null = null;
  let box: HTMLTextAreaElement | null = null;
  const listening = new AbortController();

  function float(nextEntry: HTMLElement | null, nextBox: HTMLTextAreaElement | null): void {
    const before = { key: entry?.dataset.gutterKey ?? null, box };
    entry = nextEntry;
    box = nextBox;
    const key = entry?.dataset.gutterKey ?? null;
    if (key !== before.key || box !== before.box) onchange(key, box);
  }

  // Floats the entry holding `target` if it's a text box in this gutter.
  function startAt(target: EventTarget | null): boolean {
    if (!(target instanceof HTMLTextAreaElement) || !gutter.contains(target)) return false;
    const owner = target.closest<HTMLElement>(ENTRY);
    if (!owner) return false;
    float(owner, target);
    return true;
  }

  // The entry the last press landed in, if any. Clicking something that
  // takes no focus, such as a card's text, leaves the cursor on nothing. So
  // does clicking a control that then goes away, as Edit does. Either way
  // you are still in the card you pressed.
  let pressed: Element | null = null;

  // Whether the floating entry stays afloat, with the cursor now on
  // `focused`, or on nothing.
  function settle(focused: Node | null): void {
    if (!entry || !box) return;
    if (!gutter.contains(entry) || !entry.contains(box)) return float(null, null);
    if (focused !== null ? entry.contains(focused) : pressed === entry) return;
    if (box.value.trim() !== "") return;
    if (entry.dataset.gutterKind !== "cards") return;
    float(null, null);
  }

  // A press comes before any change of focus, and a press on something that
  // takes no focus changes none, so a press is also where the cursor goes.
  document.addEventListener(
    "pointerdown",
    (e) => {
      pressed = e.target instanceof Element ? e.target.closest(ENTRY) : null;
      settle(e.target instanceof Node ? e.target : null);
    },
    { capture: true, signal: listening.signal },
  );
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
  const watch = new MutationObserver(() =>
    settle(document.activeElement === document.body ? null : document.activeElement),
  );
  watch.observe(gutter, { childList: true, subtree: true });
  startAt(document.activeElement);

  return {
    destroy() {
      listening.abort();
      watch.disconnect();
    },
  };
}

// The insets, in px from the doc panel's top and bottom edges, at which a
// floating entry sticks. An entry that fits sticks FLOAT_GAP inside both
// edges. Sticking a taller entry's top there would push a text box near its
// bottom out of view, and typing would then scroll the doc to follow the
// caret. So a taller entry gets the insets that hold its text box FLOAT_GAP
// inside, and the rest of the entry runs past the edges. A box that is itself
// taller than the panel shows its top: CSS gives the top inset precedence.
export function floatInsets(m: {
  entryHeight: number;
  boxTop: number;
  boxBottom: number;
  panelHeight: number;
}): { top: number; bottom: number } {
  if (m.entryHeight <= m.panelHeight - 2 * FLOAT_GAP) return { top: FLOAT_GAP, bottom: FLOAT_GAP };
  return { top: FLOAT_GAP - m.boxTop, bottom: FLOAT_GAP - (m.entryHeight - m.boxBottom) };
}

// The nearest ancestor that scrolls, which is what a sticky box sticks to.
export function scrollContainerOf(el: Element): HTMLElement | null {
  for (let node = el.parentElement; node; node = node.parentElement) {
    if (/^(auto|scroll|hidden|overlay)$/.test(getComputedStyle(node).overflowY)) return node;
  }
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null;
}
