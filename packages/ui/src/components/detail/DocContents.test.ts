import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import DocContents from "./DocContents.svelte";

let scroller: HTMLElement;
// The host's history hook: called with the entry's id before each jump.
let onjump: ReturnType<typeof vi.fn>;

function docBody(html: string): HTMLElement {
  const body = document.createElement("div");
  body.innerHTML = html;
  scroller.appendChild(body);
  return body;
}

// jsdom has no layout. Give an element the viewport top a browser would report.
function placeAt(el: Element, top: number, height = 20): void {
  el.getBoundingClientRect = () =>
    ({ top, bottom: top + height, left: 0, right: 0, width: 0, height, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
}

// The texts of the entries marked as the section you're in.
function marked(): (string | undefined)[] {
  return Array.from(toc()!.querySelectorAll('[aria-current="location"]'), (el) => el.textContent?.trim());
}

const DOC =
  '<h1 id="guide">Guide</h1><p>Intro.</p>' +
  '<h2 id="install">Install</h2><h3 id="from-source">From source</h3>' +
  '<h4 id="flags">Flags</h4><h2>Appendix</h2>';

const toggle = () => screen.getByRole("button", { name: "Contents" }) as HTMLButtonElement;
const toc = () => screen.queryByRole("navigation", { name: "Contents" });
const scrolledTo = () => vi.mocked(Element.prototype.scrollIntoView).mock.contexts;

function renderContents(body: HTMLElement | null) {
  return render(DocContents, { props: { body, scroller, onjump } });
}

beforeEach(() => {
  scroller = document.createElement("div");
  document.body.appendChild(scroller);
  Element.prototype.scrollIntoView = vi.fn();
  onjump = vi.fn();
});

afterEach(() => {
  cleanup();
  scroller.remove();
});

describe("DocContents", () => {
  it("is disabled until the doc renders", () => {
    renderContents(null);
    expect(toggle().disabled).toBe(true);
  });

  it("is disabled for a doc with no headings", () => {
    renderContents(docBody("<p>No headings here.</p>"));
    expect(toggle().disabled).toBe(true);
  });

  it("lists the headings three levels deep, indented by level", async () => {
    renderContents(docBody(DOC));
    await fireEvent.click(toggle());
    const items = Array.from(toc()!.querySelectorAll("li"));
    expect(items.map((li) => [li.textContent?.trim(), li.dataset.level])).toEqual([
      ["Guide", "0"], ["Install", "1"], ["From source", "2"], ["Appendix", "1"],
    ]);
  });

  it("jumps to a section, closes, and refocuses the button", async () => {
    const body = docBody(DOC);
    renderContents(body);
    await fireEvent.click(toggle());
    const notPrevented = await fireEvent.click(screen.getByRole("link", { name: "Install" }));
    expect(notPrevented).toBe(false);
    expect(scrolledTo()).toHaveLength(1);
    expect(scrolledTo()[0]).toBe(body.querySelector("#install"));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    expect(toc()).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it("reports each jump before it scrolls, so history can save the spot it leaves", async () => {
    renderContents(docBody(DOC));
    await fireEvent.click(toggle());
    await fireEvent.click(screen.getByRole("link", { name: "Install" }));
    expect(onjump.mock.calls).toEqual([["install"]]);
    expect(onjump.mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(Element.prototype.scrollIntoView).mock.invocationCallOrder[0]!,
    );
  });

  it("leaves a modified click to the browser", async () => {
    renderContents(docBody(DOC));
    await fireEvent.click(toggle());
    const notPrevented = await fireEvent.click(screen.getByRole("link", { name: "Install" }), { metaKey: true });
    expect(notPrevented).toBe(true);
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
    expect(onjump).not.toHaveBeenCalled();
    expect(toc()).not.toBeNull();
  });

  it("jumps to a heading that has no id", async () => {
    const body = docBody(DOC);
    renderContents(body);
    await fireEvent.click(toggle());
    await fireEvent.click(screen.getByRole("button", { name: "Appendix" }));
    expect(scrolledTo()).toHaveLength(1);
    expect(scrolledTo()[0]).toBe(body.querySelector("h2:not([id])"));
    // No id, so no section for the URL.
    expect(onjump.mock.calls).toEqual([[""]]);
  });

  it("closes on Escape without letting the app see it, and refocuses the button", async () => {
    renderContents(docBody(DOC));
    await fireEvent.click(toggle());
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    document.dispatchEvent(escape);
    await tick();
    expect(escape.defaultPrevented).toBe(true);
    expect(toc()).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it("closes on a click outside, but not on a click inside", async () => {
    renderContents(docBody(DOC));
    await fireEvent.click(toggle());
    await fireEvent.mouseDown(toc()!);
    expect(toc()).not.toBeNull();
    await fireEvent.mouseDown(document.body);
    expect(toc()).toBeNull();
  });

  it("marks the section at the top of the view", async () => {
    const body = docBody(DOC);
    placeAt(scroller, 100);
    placeAt(body.querySelector("#guide")!, -900);
    placeAt(body.querySelector("#install")!, -300);
    placeAt(body.querySelector("#from-source")!, 100.5);
    placeAt(body.querySelector("#flags")!, 400);
    placeAt(body.querySelector("h2:not([id])")!, 700);
    renderContents(body);
    await fireEvent.click(toggle());
    const marked = Array.from(toc()!.querySelectorAll('[aria-current="location"]'));
    expect(marked.map((el) => el.textContent?.trim())).toEqual(["From source"]);
  });

  it("marks nothing while you're in a preamble above the first heading", async () => {
    const body = docBody("<p>A preamble.</p>" + DOC);
    placeAt(scroller, 0, 600);
    for (const h of body.querySelectorAll("h1, h2, h3, h4")) placeAt(h, 50);
    renderContents(body);
    await fireEvent.click(toggle());
    expect(toc()!.querySelector("[aria-current]")).toBeNull();
  });

  it("builds the list when it first opens, not when it mounts", async () => {
    const body = docBody(DOC);
    renderContents(body);
    body.insertAdjacentHTML("beforeend", '<h2 id="later">Later</h2>');
    await fireEvent.click(toggle());
    expect(screen.getByRole("link", { name: "Later" })).toBeTruthy();
  });

  it("keeps the list it built when it opens again", async () => {
    const body = docBody(DOC);
    renderContents(body);
    await fireEvent.click(toggle());
    await fireEvent.click(toggle());
    body.insertAdjacentHTML("beforeend", '<h2 id="after">After</h2>');
    await fireEvent.click(toggle());
    expect(screen.queryByRole("link", { name: "After" })).toBeNull();
    expect(screen.getByRole("link", { name: "Install" })).toBeTruthy();
  });
});

describe("DocContents current section at the ends of a doc", () => {
  // The doc's end keeps a jumped-to heading from reaching the top: the
  // section above it still spans the top of the view.
  function placeNearEnd(body: HTMLElement): void {
    placeAt(scroller, 100, 600);
    placeAt(body.querySelector("#guide")!, -1500);
    placeAt(body.querySelector("#install")!, -300);
    placeAt(body.querySelector("#from-source")!, 336);
    placeAt(body.querySelector("#flags")!, 450);
    placeAt(body.querySelector("h2:not([id])")!, 560);
  }

  async function jumpTo(name: string): Promise<void> {
    await fireEvent.click(toggle());
    await fireEvent.click(screen.getByRole("link", { name }));
  }

  it("marks the first section at the very top of the doc, below the view's padding", async () => {
    const body = docBody(DOC);
    placeAt(scroller, 100, 600);
    placeAt(body.querySelector("#guide")!, 140);
    placeAt(body.querySelector("#install")!, 500);
    placeAt(body.querySelector("#from-source")!, 900);
    placeAt(body.querySelector("#flags")!, 1000);
    placeAt(body.querySelector("h2:not([id])")!, 1300);
    renderContents(body);
    await fireEvent.click(toggle());
    expect(marked()).toEqual(["Guide"]);
  });

  it("after a jump, marks the section it went to, even when the doc's end keeps it from the top", async () => {
    const body = docBody(DOC);
    renderContents(body);
    await jumpTo("From source");
    placeNearEnd(body);
    await fireEvent.click(toggle());
    expect(marked()).toEqual(["From source"]);
  });

  it("keeps the jump when the key pressed is on Contents itself", async () => {
    const body = docBody(DOC);
    renderContents(body);
    await jumpTo("From source");
    placeNearEnd(body);
    await fireEvent.keyDown(toggle(), { key: "Enter" });
    await fireEvent.click(toggle());
    expect(marked()).toEqual(["From source"]);
  });

  it.each([
    ["a wheel", () => fireEvent.wheel(scroller)],
    ["a touch scroll", () => fireEvent.touchMove(scroller)],
    ["a key press in the doc", () => fireEvent.keyDown(document.body, { key: "PageUp" })],
    ["Back or Forward", () => window.dispatchEvent(new PopStateEvent("popstate"))],
  ])("forgets the jump after %s", async (_input, scrollTheDoc) => {
    const body = docBody(DOC);
    renderContents(body);
    await jumpTo("From source");
    placeNearEnd(body);
    await scrollTheDoc();
    await fireEvent.click(toggle());
    expect(marked()).toEqual(["Install"]);
  });

  it("forgets the jump once its heading is out of view", async () => {
    const body = docBody(DOC);
    renderContents(body);
    await jumpTo("From source");
    placeNearEnd(body);
    placeAt(body.querySelector("#from-source")!, 800);
    await fireEvent.click(toggle());
    expect(marked()).toEqual(["Install"]);
  });
});
