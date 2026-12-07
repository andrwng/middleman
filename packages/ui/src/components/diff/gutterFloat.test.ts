import { afterEach, describe, expect, it, vi } from "vitest";
import { floatInsets, scrollContainerOf, trackFloatingEntry, type FloatTracker } from "./gutterFloat.js";

// Gutter entries as CommentGutter renders them: A and B are blocks with
// cards, and C is a new comment (or an Ask Claude question).
const A = "block:1";
const B = "block:2";
const C = "composer:9:RIGHT";

let tracker: FloatTracker | null = null;
const onchange = vi.fn<(key: string | null, box: HTMLTextAreaElement | null) => void>();

// The keys the tracker reported floating, in order.
const floats = () => onchange.mock.calls.map(([key]) => key);

afterEach(() => {
  tracker?.destroy();
  tracker = null;
  onchange.mockReset();
  document.body.innerHTML = "";
});

// A gutter whose entries each hold a text box and a button, and a button
// outside the gutter, such as Contents.
function setup(composerKind = "composer-diff") {
  document.body.innerHTML = `
    <div class="comment-gutter">
      <div class="comment-gutter__entry" data-gutter-key="${A}" data-gutter-kind="cards">
        <p>A thread's comment</p><textarea></textarea><button>Send</button>
      </div>
      <div class="comment-gutter__entry" data-gutter-key="${B}" data-gutter-kind="cards">
        <p>Another thread's comment</p><textarea></textarea><button>Send</button>
      </div>
      <div class="comment-gutter__entry" data-gutter-key="${C}" data-gutter-kind="${composerKind}">
        <textarea></textarea><button>Cancel</button>
      </div>
    </div>
    <button id="outside">Contents</button>
    <p id="doc">The doc's text</p>`;
  const gutter = document.querySelector<HTMLElement>(".comment-gutter")!;
  const entry = (key: string) => gutter.querySelector<HTMLElement>(`[data-gutter-key="${key}"]`)!;
  return {
    gutter,
    entry,
    box: (key: string) => entry(key).querySelector("textarea")!,
    button: (key: string) => entry(key).querySelector("button")!,
    text: (key: string) => entry(key).querySelector("p")!,
    outside: document.querySelector<HTMLButtonElement>("#outside")!,
    doc: document.querySelector<HTMLElement>("#doc")!,
  };
}

function track(gutter: HTMLElement): void {
  tracker = trackFloatingEntry(gutter, onchange);
}

// A press of the mouse or a finger, which comes before any change of focus.
function press(el: Element): void {
  el.dispatchEvent(new Event("pointerdown", { bubbles: true }));
}

// Let MutationObserver callbacks run.
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("trackFloatingEntry", () => {
  it("floats the entry whose text box you move the cursor into", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    expect(floats()).toEqual([A]);
  });

  it("reports the box you're writing in, and a move to another box in the same card", () => {
    const g = setup();
    track(g.gutter);
    const first = g.box(A);
    first.focus();
    // Editing one of the thread's comments, below its reply box.
    const second = document.createElement("textarea");
    g.entry(A).append(second);
    second.focus();
    expect(onchange.mock.calls).toEqual([[A, first], [A, second]]);
  });

  it("doesn't float for the cursor on a card's button alone", () => {
    const g = setup();
    track(g.gutter);
    g.button(A).focus();
    expect(floats()).toEqual([]);
  });

  it("keeps floating when you click into the doc with text in the box", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).value = "half a thought";
    g.box(A).blur();
    expect(floats()).toEqual([A]);
  });

  it("keeps floating when the cursor moves to something focusable outside the gutter", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).value = "half a thought";
    g.outside.focus();
    expect(floats()).toEqual([A]);
  });

  it("stops floating when you click away from an empty box in a card", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).blur();
    expect(floats()).toEqual([A, null]);
  });

  it.each(["composer-diff", "composer-ask"])(
    "keeps a new comment's box floating while it's open, even empty (%s)",
    (kind) => {
      const g = setup(kind);
      track(g.gutter);
      g.box(C).focus();
      g.box(C).blur();
      expect(floats()).toEqual([C]);
    },
  );

  it("keeps floating while the cursor is anywhere in the card", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.button(A).focus();
    g.box(A).focus();
    // Coming back to the box is not a new float.
    expect(floats()).toEqual([A]);
    g.button(A).focus();
    g.button(A).blur();
    expect(floats()).toEqual([A, null]);
  });

  it("keeps floating when you click on the card's text", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    // The text takes no focus, so the cursor goes to nothing.
    press(g.text(A));
    g.box(A).blur();
    expect(floats()).toEqual([A]);
  });

  it("keeps floating when a control you click in the card goes away, as Edit does", async () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    press(g.button(A));
    g.button(A).focus();
    // Chrome blurs the control as it's removed; other browsers don't.
    g.button(A).dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    g.button(A).remove();
    await flush();
    expect(floats()).toEqual([A]);
  });

  it("stops floating when you then click outside the card, with its box empty", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    press(g.text(A));
    g.box(A).blur();
    expect(floats()).toEqual([A]);
    press(g.doc);
    expect(floats()).toEqual([A, null]);
  });

  it("stops floating when the box goes away, as when you save an edit", async () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).value = "x";
    // The cursor is on the card's Save button when the edit closes.
    g.button(A).focus();
    g.box(A).remove();
    await flush();
    expect(floats()).toEqual([A, null]);
  });

  it("stops floating when its entry goes away, as when you save a new comment", async () => {
    const g = setup();
    track(g.gutter);
    g.box(C).focus();
    g.outside.focus();
    g.entry(C).remove();
    await flush();
    expect(floats()).toEqual([C, null]);
  });

  it("stops floating when the box is replaced by a new one", async () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).value = "x";
    g.outside.focus();
    g.box(A).replaceWith(document.createElement("textarea"));
    await flush();
    expect(floats()).toEqual([A, null]);
  });

  it("keeps floating when the card re-renders around the box", async () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).value = "x";
    g.outside.focus();
    g.entry(A).append(document.createElement("p"));
    g.button(A).remove();
    await flush();
    expect(floats()).toEqual([A]);
  });

  it("moves the float to another card's text box", () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).value = "x";
    g.box(B).focus();
    expect(floats()).toEqual([A, B]);
    // A, with its text, doesn't take the float back.
    g.box(B).blur();
    expect(floats()).toEqual([A, B, null]);
  });

  it("floats at once when the cursor is already in a box", () => {
    const g = setup();
    g.box(A).focus();
    track(g.gutter);
    expect(floats()).toEqual([A]);
  });

  it("after a reply is sent, floats until the cursor leaves the card", async () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    g.box(A).value = "reply";
    g.button(A).focus();
    // Sending clears the box, and the reply joins the thread.
    g.box(A).value = "";
    g.entry(A).append(document.createElement("p"));
    await flush();
    expect(floats()).toEqual([A]);
    g.button(A).blur();
    expect(floats()).toEqual([A, null]);
  });

  it("ignores text boxes outside the gutter", () => {
    const g = setup();
    track(g.gutter);
    const other = document.createElement("textarea");
    document.body.append(other);
    other.focus();
    expect(floats()).toEqual([]);
  });

  it("stops listening once destroyed", async () => {
    const g = setup();
    track(g.gutter);
    g.box(A).focus();
    tracker!.destroy();
    g.box(A).remove();
    await flush();
    g.box(B).focus();
    expect(floats()).toEqual([A]);
  });
});

describe("floatInsets", () => {
  it("holds a card that fits 8px inside the panel's edges", () => {
    expect(floatInsets({ entryHeight: 300, boxTop: 40, boxBottom: 100, panelHeight: 580 })).toEqual({
      top: 8,
      bottom: 8,
    });
  });

  it("lets a card taller than the panel run past its edges, holding its text box 8px inside", () => {
    // A thread 1003px tall, with its reply box 900-960px down it.
    expect(floatInsets({ entryHeight: 1003, boxTop: 900, boxBottom: 960, panelHeight: 580 })).toEqual({
      top: -892,
      bottom: -35,
    });
  });

  it("counts a card as fitting while it clears both 8px gaps", () => {
    expect(floatInsets({ entryHeight: 564, boxTop: 500, boxBottom: 560, panelHeight: 580 })).toEqual({
      top: 8,
      bottom: 8,
    });
    expect(floatInsets({ entryHeight: 565, boxTop: 500, boxBottom: 560, panelHeight: 580 })).toEqual({
      top: -492,
      bottom: 3,
    });
  });
});

describe("scrollContainerOf", () => {
  it("finds the nearest ancestor that scrolls, which a floating card sticks to", () => {
    document.body.innerHTML = `
      <div id="panel" style="overflow-y: auto">
        <div style="overflow-y: visible"><div id="card"></div></div>
      </div>`;
    expect(scrollContainerOf(document.querySelector("#card")!)).toBe(document.querySelector("#panel"));
  });
});
