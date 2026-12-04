import { describe, expect, it } from "vitest";
import { buildOutline, currentEntryIndex, readHeadings, type DocHeading } from "./docOutline";

function bodyWith(html: string): HTMLElement {
  const body = document.createElement("div");
  body.innerHTML = html;
  return body;
}

// A heading as the doc view renders it: the text in an anchor span, the
// L<n> badge, then the hover comment and ask buttons the block walk adds.
function rendered(tag: string, id: string, text: string, line: number): string {
  return (
    `<${tag}${id ? ` id="${id}"` : ""}><span class="rmd-anchor">${text}</span>` +
    `<span class="rmd-line">L${line}</span>` +
    `<div class="rmd-line-actions"><button>+</button><button>?</button></div></${tag}>`
  );
}

function heading(depth: number, text: string): DocHeading {
  return { el: document.createElement(`h${depth}`), depth, id: text.toLowerCase(), text };
}

describe("readHeadings", () => {
  it("reads the top-level headings in order, without the line badge or hover buttons", () => {
    const body = bodyWith(
      rendered("h1", "guide", "Guide", 1) + "<p>Intro.</p>" + rendered("h2", "install", "Install", 5),
    );
    const headings = readHeadings(body);
    expect(headings.map((h) => [h.depth, h.id, h.text])).toEqual([
      [1, "guide", "Guide"],
      [2, "install", "Install"],
    ]);
    expect(headings[1]!.el).toBe(body.querySelector("#install"));
  });

  it("leaves out headings in a blockquote, a list, a collapsible section, or a comment card", () => {
    const body = bodyWith(
      rendered("h2", "top", "Top", 1) +
        '<blockquote><h2 id="quoted">Quoted</h2></blockquote>' +
        '<ul><li><h3 id="listed">Listed</h3></li></ul>' +
        '<details><summary>More</summary><h2 id="folded">Folded</h2></details>' +
        '<div class="rmd-thread-wrap"><h2>From a comment</h2></div>',
    );
    expect(readHeadings(body).map((h) => h.text)).toEqual(["Top"]);
  });

  it("lists a heading wrapped in another element, such as a centered title block", () => {
    const body = bodyWith(
      '<div align="center">' + rendered("h1", "project", "Project", 3) + "</div>" +
        rendered("h2", "install", "Install", 7),
    );
    expect(readHeadings(body).map((h) => [h.depth, h.text])).toEqual([
      [1, "Project"],
      [2, "Install"],
    ]);
  });

  it("judges nesting only inside the doc body", () => {
    const item = document.createElement("li");
    const body = bodyWith(rendered("h2", "install", "Install", 1));
    item.appendChild(body);
    expect(readHeadings(body).map((h) => h.text)).toEqual(["Install"]);
  });

  it("reads a heading that is only an image as its alt text", () => {
    const body = bodyWith(
      '<h1 id="logo"><span class="rmd-anchor"><img alt="Logo" src="logo.png"></span>' +
        '<span class="rmd-line">L1</span></h1>',
    );
    expect(readHeadings(body).map((h) => h.text)).toEqual(["Logo"]);
  });

  it("keeps a heading that has no id", () => {
    const body = bodyWith(rendered("h2", "", "Appendix", 3));
    expect(readHeadings(body).map((h) => [h.id, h.text])).toEqual([["", "Appendix"]]);
  });

  it("collapses whitespace and skips a heading with no text", () => {
    const body = bodyWith(
      rendered("h2", "two-words", "  Two\n  words ", 1) + rendered("h2", "section", "", 4),
    );
    expect(readHeadings(body).map((h) => h.text)).toEqual(["Two words"]);
  });
});

describe("buildOutline", () => {
  it("keeps three levels counted from the doc's top level", () => {
    const outline = buildOutline([
      heading(1, "A"), heading(2, "B"), heading(3, "C"), heading(4, "D"), heading(2, "E"),
    ]);
    expect(outline.map((e) => [e.text, e.level])).toEqual([["A", 0], ["B", 1], ["C", 2], ["E", 1]]);
  });

  it("counts from the top level the doc actually uses", () => {
    const outline = buildOutline([heading(2, "A"), heading(3, "B"), heading(4, "C"), heading(5, "D")]);
    expect(outline.map((e) => [e.text, e.level])).toEqual([["A", 0], ["B", 1], ["C", 2]]);
  });

  it("returns an empty outline for a doc with no headings", () => {
    expect(buildOutline([])).toEqual([]);
  });
});

describe("currentEntryIndex", () => {
  it("picks the last heading at or above the top of the view", () => {
    expect(currentEntryIndex([-500, -20, 300], 0)).toBe(1);
  });

  it("picks the heading a jump just put at the top, despite a sub-pixel offset", () => {
    expect(currentEntryIndex([-400, 100.5, 900], 100)).toBe(1);
  });

  it("does not pick a heading that is still below the top", () => {
    expect(currentEntryIndex([-400, 110], 100)).toBe(0);
  });

  it("picks nothing while the view is above the first heading", () => {
    expect(currentEntryIndex([50, 400], 0)).toBe(-1);
  });
});
