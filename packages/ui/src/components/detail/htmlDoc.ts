// Docs mode shows an HTML doc as the live page, in a sandboxed frame
// (HtmlDocView), instead of rendering it as markdown.

// A doc is an HTML page when its path ends in .html or .htm, in any case.
export function isHtmlDoc(path: string): boolean {
  return /\.html?$/i.test(path);
}

// The frame's srcdoc for an HTML doc's text. A srcdoc page resolves links
// against middleman's URL, so clicking an in-page "#section" link would
// load middleman inside the frame. A base of about:srcdoc makes such links
// resolve against the page itself, so they scroll it. The base goes after
// the page's text, which keeps the page's doctype first. The first base in
// a document wins, so a page with its own base keeps it.
export function htmlDocSrcdoc(html: string): string {
  return html + '<base href="about:srcdoc">';
}
