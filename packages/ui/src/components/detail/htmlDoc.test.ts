import { describe, expect, it } from "vitest";
import { htmlDocSrcdoc, isHtmlDoc } from "./htmlDoc.js";

describe("isHtmlDoc", () => {
  it.each(["viz.html", "docs/page.htm", "VIZ.HTML"])("is true for %s", (path) => {
    expect(isHtmlDoc(path)).toBe(true);
  });

  it.each(["README.md", "site.html/readme.md", "notes.htmlx"])("is false for %s", (path) => {
    expect(isHtmlDoc(path)).toBe(false);
  });
});

describe("htmlDocSrcdoc", () => {
  it("appends a base of about:srcdoc after the page, so the doctype stays first", () => {
    const page = "<!DOCTYPE html><html><body>x</body></html>";
    const srcdoc = htmlDocSrcdoc(page);
    expect(srcdoc).toBe(page + '<base href="about:srcdoc">');
    expect(srcdoc.startsWith("<!DOCTYPE html>")).toBe(true);
  });
});
