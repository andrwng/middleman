import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/svelte";
import HtmlDocView from "./HtmlDocView.svelte";
import { WORKING_TREE_SENTINEL } from "../../utils/worktreeSentinel.js";

const props = { owner: "local", name: "demo", number: 42, path: "pages/viz.html" };
const realFetch = globalThis.fetch;

// Typed to match the global `fetch` signature so `.mock.calls` and
// toHaveBeenCalledWith see its arguments.
function respondWith(
  body: unknown,
  init: { ok?: boolean; status?: number; statusText?: string } = {},
) {
  return vi.fn<typeof fetch>(async () => ({
    ok: init.ok ?? true,
    status: init.status ?? 200,
    statusText: init.statusText ?? "OK",
    json: async () => body,
  }) as unknown as Response);
}

function frameIn(container: HTMLElement): HTMLIFrameElement | null {
  return container.querySelector<HTMLIFrameElement>("iframe.html-doc__frame");
}

afterEach(() => {
  cleanup();
  globalThis.fetch = realFetch;
});

describe("HtmlDocView", () => {
  it("renders the fetched page in a frame sandboxed to scripts only", async () => {
    const fetchMock = respondWith({ content: "<p>hi</p>", truncated: false });
    globalThis.fetch = fetchMock;
    const { container } = render(HtmlDocView, { props });

    await waitFor(() => expect(frameIn(container)).toBeTruthy());
    const frame = frameIn(container)!;
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts");
    expect(frame.getAttribute("srcdoc")).toBe('<p>hi</p><base href="about:srcdoc">');
    expect(frame.getAttribute("title")).toBe("pages/viz.html");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/repos/local/demo/pulls/42/blob?path=pages%2Fviz.html&sha=" +
        encodeURIComponent(WORKING_TREE_SENTINEL),
    );
  });

  it("shows Loading… until the file arrives", () => {
    globalThis.fetch = vi.fn<typeof fetch>(() => new Promise<Response>(() => {}));
    const { container } = render(HtmlDocView, { props });

    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(frameIn(container)).toBeNull();
  });

  it("shows the fetch error", async () => {
    globalThis.fetch = respondWith({}, { ok: false, status: 404, statusText: "Not Found" });
    const { container } = render(HtmlDocView, { props });

    await waitFor(() => expect(screen.getByText("Fetch blob: 404 Not Found")).toBeTruthy());
    expect(frameIn(container)).toBeNull();
  });

  it("shows too large for a truncated file", async () => {
    globalThis.fetch = respondWith({ content: "", truncated: true });
    const { container } = render(HtmlDocView, { props });

    await waitFor(() => expect(screen.getByText("File too large to render inline.")).toBeTruthy());
    expect(frameIn(container)).toBeNull();
  });
});
