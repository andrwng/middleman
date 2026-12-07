import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDocHistory, SAVE_DELAY_MS, SCROLL_STATE_KEY, type DocHistory } from "./docHistory";

const DOC_URL = "/pulls/o/r/1/doc?path=a.md";

let scroller: HTMLElement;
let top = 0;
let docHistory: DocHistory | null = null;

// Start on `url` with a doc panel holding two sections, then watch it.
function setup(url = DOC_URL): DocHistory {
  history.replaceState(null, "", url);
  docHistory = createDocHistory(scroller);
  return docHistory;
}

// Back or Forward, resolved once the step's popstate has been handled.
function step(go: () => void): Promise<void> {
  return new Promise((resolve) => {
    window.addEventListener("popstate", () => resolve(), { once: true });
    go();
  });
}
const back = () => step(() => history.back());
const forward = () => step(() => history.forward());

const scrolledTo = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts;
const savedTop = () => (history.state as Record<string, unknown> | null)?.[SCROLL_STATE_KEY];

beforeEach(() => {
  scroller = document.createElement("div");
  scroller.innerHTML = '<h2 id="setup">Setup</h2><p>Text.</p><h2 id="café">Café</h2>';
  top = 0;
  Object.defineProperty(scroller, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (v: number) => {
      top = v;
    },
  });
  document.body.appendChild(scroller);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  docHistory?.destroy();
  docHistory = null;
  scroller.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("docHistory", () => {
  it("records a jump: the section goes into the URL as a new entry", () => {
    const h = setup();
    const length = history.length;
    h.recordJump("setup");
    expect(location.pathname + location.search).toBe(DOC_URL);
    expect(location.hash).toBe("#setup");
    expect(history.length).toBe(length + 1);
  });

  it("a heading with no id adds an entry with no section", () => {
    const h = setup();
    const length = history.length;
    h.recordJump("");
    expect(location.hash).toBe("");
    expect(history.length).toBe(length + 1);
  });

  it("Back returns to the spot you left, and Forward to where you were after the jump", async () => {
    const h = setup();
    top = 300;
    h.recordJump("setup");
    top = 900;
    h.recordJump("café");
    top = 1500;

    await back();
    expect(top).toBe(900);
    await back();
    expect(top).toBe(300);
    await forward();
    expect(top).toBe(900);
  });

  it("saves the position shortly after scrolling stops", () => {
    vi.useFakeTimers();
    setup();
    top = 640;
    scroller.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(SAVE_DELAY_MS - 1);
    expect(savedTop()).toBeUndefined();
    vi.advanceTimersByTime(1);
    expect(savedTop()).toBe(640);
  });

  it("Back right after scrolling keeps the spot saved for the entry it goes back to", async () => {
    const h = setup();
    top = 300;
    h.recordJump("setup");
    top = 900;
    scroller.dispatchEvent(new Event("scroll"));
    await back();
    expect(top).toBe(300);
    // The save still pending from that scroll must not write 900 here.
    await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY_MS + 50));
    expect(savedTop()).toBe(300);
  });

  it("an entry with no saved position falls back to its section", async () => {
    setup();
    history.pushState(null, "", DOC_URL + "#setup");
    history.pushState(null, "", DOC_URL + "#other");
    await back();
    expect(scrolledTo()).toEqual([scroller.querySelector("#setup")]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
  });

  it("keeps a non-ASCII section id through the URL", async () => {
    const h = setup();
    h.recordJump("café");
    expect(location.hash).toBe("#caf%C3%A9");
    history.pushState(null, "", DOC_URL + "#setup");
    await back();
    expect(scrolledTo()).toEqual([scroller.querySelector('[id="café"]')]);
  });

  it("leaves the doc where it is for an entry with neither (a link to a missing section)", async () => {
    setup();
    history.pushState(null, "", DOC_URL + "#nope");
    history.pushState(null, "", DOC_URL + "#other");
    top = 420;
    await back();
    expect(top).toBe(420);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("ignores Back to another page", async () => {
    // The other page's entry holds a position, so acting on it would show.
    history.replaceState({ [SCROLL_STATE_KEY]: 75 }, "", "/pulls/o/r/1/files");
    history.pushState(null, "", DOC_URL);
    docHistory = createDocHistory(scroller);
    top = 500;
    await back();
    expect(location.pathname).toBe("/pulls/o/r/1/files");
    expect(top).toBe(500);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("a history error doesn't stop the jump", () => {
    const h = setup();
    const refuse = () => {
      throw new DOMException("Too many calls", "SecurityError");
    };
    vi.spyOn(history, "replaceState").mockImplementation(refuse);
    vi.spyOn(history, "pushState").mockImplementation(refuse);
    expect(() => h.recordJump("setup")).not.toThrow();
  });

  it("stops listening once destroyed", async () => {
    const h = setup();
    top = 300;
    h.recordJump("setup");
    top = 900;
    h.destroy();
    await back();
    expect(top).toBe(900);
  });
});
