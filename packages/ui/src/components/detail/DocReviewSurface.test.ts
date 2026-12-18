import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { tick } from "svelte";
import DocReviewSurface from "./DocReviewSurface.svelte";
import RenderedMarkdownView from "../diff/RenderedMarkdownView.svelte";
import HtmlDocView from "./HtmlDocView.svelte";
import { STORES_KEY, NAVIGATE_KEY } from "../../context.js";
import { createDiffStore } from "../../stores/diff.svelte.js";
import { createAIStore } from "../../stores/ai.svelte.js";
import { createDetailStore } from "../../stores/detail.svelte.js";
import { createReviewThreadsStore } from "../../stores/reviewThreads.svelte.js";
import { WORKING_TREE_SENTINEL } from "../../utils/worktreeSentinel.js";
import type { MiddlemanClient } from "../../types.js";

// RenderedMarkdownView fetches the blob inline; stub it out.
vi.mock("../diff/RenderedMarkdownView.svelte", () => ({
  default: vi.fn().mockImplementation(() => ({
    $$: {},
  })),
}));

// HtmlDocView fetches the blob too; stub it the same way.
vi.mock("./HtmlDocView.svelte", () => ({
  default: vi.fn().mockImplementation(() => ({
    $$: {},
  })),
}));

function stubClient(): MiddlemanClient {
  return {
    GET: vi.fn(async () => ({ data: undefined, error: undefined })),
    POST: vi.fn(async () => ({ data: undefined, error: undefined })),
    DELETE: vi.fn(async () => ({ data: undefined, error: undefined })),
  } as unknown as MiddlemanClient;
}

function makeStores() {
  const client = stubClient();
  const diff = createDiffStore({ client });
  return {
    diff,
    ai: createAIStore(),
    detail: createDetailStore({ client: null as unknown as MiddlemanClient }),
    reviewThreads: createReviewThreadsStore({ client }),
  };
}

function renderSurface(docPath = "docs/README.md") {
  const navigateFn = vi.fn();
  const stores = makeStores();
  const result = render(DocReviewSurface, {
    props: {
      owner: "local",
      name: "demo",
      number: 42,
      path: docPath,
      basePath: "/",
    },
    context: new Map<symbol, unknown>([
      [STORES_KEY, stores],
      [NAVIGATE_KEY, navigateFn],
    ]),
  });
  return { ...result, navigateFn, stores };
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  cleanup();
});

describe("DocReviewSurface", () => {
  it("renders a back affordance linking to the files review route", () => {
    renderSurface();
    // There should be a back button/link to the /files route. Matched by
    // exact name: the new per-doc "Review (N)" button also contains
    // "review" and would otherwise collide with a /review/i regex match.
    const back = screen.getByRole("button", { name: "← Review" });
    expect(back).toBeTruthy();
  });

  it("clicking the back affordance navigates to the review route without basePath prefix", () => {
    const { navigateFn } = renderSurface();
    const back = screen.getByRole("button", { name: "← Review" });
    back.click();
    expect(navigateFn).toHaveBeenCalledWith(
      "/pulls/local/demo/42/files",
    );
  });

  it("renders an open-in-new-tab anchor whose href contains /doc?path= and the encoded path", () => {
    renderSurface("docs/README.md");
    const link = screen.getByRole("link");
    const href = link.getAttribute("href") ?? "";
    expect(href).toContain("/doc?path=");
    expect(href).toContain(encodeURIComponent("docs/README.md"));
  });

  it("renders the doc path", () => {
    const { container } = renderSurface("docs/README.md");
    expect(container.textContent).toContain("docs/README.md");
  });

  it("new-tab link includes basePath when basePath is /myapp/", () => {
    const navigateFn = vi.fn();
    render(DocReviewSurface, {
      props: {
        owner: "local",
        name: "demo",
        number: 42,
        path: "docs/guide.md",
        basePath: "/myapp/",
      },
      context: new Map<symbol, unknown>([
        [STORES_KEY, makeStores()],
        [NAVIGATE_KEY, navigateFn],
      ]),
    });
    const link = screen.getByRole("link");
    const href = link.getAttribute("href") ?? "";
    expect(href).toContain("/myapp/pulls/");
    expect(href).toContain(encodeURIComponent("docs/guide.md"));
  });

  it("passes commentLayout=\"gutter\" to RenderedMarkdownView", () => {
    renderSurface();
    const mock = vi.mocked(RenderedMarkdownView);
    // Svelte 5 calls the component function as Component(anchor, props).
    // The second argument is the props object.
    const props = mock.mock.calls[0]?.[1] as Record<string, unknown>;
    expect(props).toBeDefined();
    expect(props["commentLayout"]).toBe("gutter");
  });

  it("sets the diff store active PR on mount and resets it on unmount", () => {
    const { stores } = renderSurface();
    vi.spyOn(stores.diff, "setActivePR");

    // At this point the component has already mounted; spy was attached after.
    // Re-render with the spy in place so we can verify mount calls.
    cleanup();

    const navigateFn = vi.fn();
    const stores2 = makeStores();
    vi.spyOn(stores2.diff, "setActivePR");

    render(DocReviewSurface, {
      props: {
        owner: "local",
        name: "demo",
        number: 42,
        path: "docs/README.md",
        basePath: "/",
      },
      context: new Map<symbol, unknown>([
        [STORES_KEY, stores2],
        [NAVIGATE_KEY, navigateFn],
      ]),
    });

    expect(stores2.diff.setActivePR).toHaveBeenCalledWith("local", "demo", 42);

    cleanup();

    expect(stores2.diff.setActivePR).toHaveBeenLastCalledWith("", "", 0);
  });

  it("disables the Review button when there are no pending comments on this doc", () => {
    renderSurface("docs/README.md");
    const btn = screen.getByRole("button", { name: "Review (0)" }) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    expect(btn.disabled).toBe(true);
  });

  it("shows a Review button with the per-doc pending count and opens the scoped panel", async () => {
    const docPath = "docs/README.md";
    const stores = makeStores();
    // Seed a real draft comment on this doc, on the same store instance
    // the component will use, before mounting: the draft key is derived
    // from owner/name/number, so setActivePR must be called first with
    // the same identity the component mounts with.
    stores.diff.setActivePR("local", "demo", 42);
    stores.diff.addDraftComment({
      path: docPath,
      line: 1,
      side: "RIGHT",
      commitSha: WORKING_TREE_SENTINEL,
      body: "x",
    });

    const navigateFn = vi.fn();
    render(DocReviewSurface, {
      props: {
        owner: "local",
        name: "demo",
        number: 42,
        path: docPath,
        basePath: "/",
      },
      context: new Map<symbol, unknown>([
        [STORES_KEY, stores],
        [NAVIGATE_KEY, navigateFn],
      ]),
    });

    const btn = screen.getByRole("button", { name: "Review (1)" }) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    expect(btn.disabled).toBe(false);
    expect(screen.queryByRole("dialog", { name: "Finish review" })).toBeNull();

    await fireEvent.click(btn);

    expect(screen.getByRole("dialog", { name: "Finish review" })).toBeTruthy();
  });
});

describe("DocReviewSurface uncommitted-lines highlight", () => {
  function stubDiffResponse(matchPath: string) {
    // Typed to match the global `fetch` signature so `.mock.calls` resolves
    // to `Parameters<typeof fetch>[]` (an untyped `vi.fn(async () => (...))`
    // infers a zero-arg signature, making calls[0]?.[0] a TS2493 tuple-index
    // error against `[][]`).
    return vi.fn<typeof fetch>(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        files: [
          {
            path: matchPath,
            hunks: [
              {
                lines: [
                  { type: "context", new_num: 2 },
                  { type: "add", new_num: 3 },
                ],
              },
            ],
          },
        ],
      }),
    }) as unknown as Response);
  }

  function lastRenderedMarkdownViewProps(): Record<string, unknown> {
    const call = vi.mocked(RenderedMarkdownView).mock.calls.at(-1);
    return (call?.[1] ?? {}) as Record<string, unknown>;
  }

  it("fetches the working-tree diff and passes the added line numbers as uncommittedLines", async () => {
    const fetchMock = stubDiffResponse("docs/README.md");
    globalThis.fetch = fetchMock;

    renderSurface("docs/README.md");

    await waitFor(() => {
      const set = lastRenderedMarkdownViewProps()["uncommittedLines"] as Set<number>;
      expect(set.has(3)).toBe(true);
    });

    const set = lastRenderedMarkdownViewProps()["uncommittedLines"] as Set<number>;
    expect(set.has(2)).toBe(false);

    // The mocked fetch also observes the unrelated ai-threads poll that
    // DocReviewSurface's onMount triggers via aiStore.start(); isolate the
    // diff-specific call before asserting on its URL.
    const diffCalls = fetchMock.mock.calls.filter(([input]) =>
      String(input).includes("/diff?commit="),
    );
    expect(diffCalls).toHaveLength(1);
    const calledUrl = String(diffCalls[0]?.[0] ?? "");
    expect(calledUrl).toContain("/repos/local/demo/pulls/42/diff");
    expect(calledUrl).toContain(`commit=${encodeURIComponent(WORKING_TREE_SENTINEL)}`);
  });

  it("does not surface added lines belonging to a different file's diff entry", async () => {
    globalThis.fetch = stubDiffResponse("docs/other.md");

    renderSurface("docs/README.md");

    await waitFor(() => {
      expect(vi.mocked(RenderedMarkdownView).mock.calls.length).toBeGreaterThan(0);
    });
    // Give the fetch effect a chance to resolve before asserting the
    // negative — there is nothing to poll toward when the expected state
    // is "still empty".
    await new Promise((r) => setTimeout(r, 0));
    const set = lastRenderedMarkdownViewProps()["uncommittedLines"] as Set<number>;
    expect(set.size).toBe(0);
  });

  it("fails soft to an empty uncommittedLines set when the diff fetch rejects", async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new Error("network down");
    }) as unknown as typeof fetch;

    const { container } = renderSurface("docs/README.md");

    await waitFor(() => {
      const set = lastRenderedMarkdownViewProps()["uncommittedLines"] as Set<number>;
      expect(set.size).toBe(0);
    });
    // Fail-soft means the doc still renders normally.
    expect(container.textContent).toContain("docs/README.md");
  });

  it("fails soft to an empty uncommittedLines set when the diff fetch responds non-ok", async () => {
    globalThis.fetch = vi.fn(async () => ({
      ok: false,
      status: 500,
    }) as unknown as Response);

    renderSurface("docs/README.md");

    await waitFor(() => {
      const set = lastRenderedMarkdownViewProps()["uncommittedLines"] as Set<number>;
      expect(set.size).toBe(0);
    });
  });
});

describe("DocReviewSurface contents", () => {
  function renderedBody(html: string): HTMLElement {
    const body = document.createElement("div");
    body.innerHTML = html;
    return body;
  }
  // RenderedMarkdownView is mocked: take the onrendered the surface gave it.
  function onrenderedProp(): (body: HTMLElement) => void {
    const props = vi.mocked(RenderedMarkdownView).mock.calls.at(-1)![1] as Record<string, unknown>;
    return props["onrendered"] as (body: HTMLElement) => void;
  }
  const contents = () => screen.getByRole("button", { name: "Contents" }) as HTMLButtonElement;

  it("keeps Contents disabled until the doc renders", () => {
    renderSurface();
    expect(contents().disabled).toBe(true);
  });

  it("lists the rendered doc's headings once the view reports its body", async () => {
    renderSurface();
    onrenderedProp()(renderedBody('<h2 id="alpha">Alpha</h2>'));
    await tick();
    expect(contents().disabled).toBe(false);
    await fireEvent.click(contents());
    expect(screen.getByRole("link", { name: "Alpha" })).toBeTruthy();
  });

  it("closes Contents and lists the new headings when the doc renders again", async () => {
    renderSurface();
    const body = renderedBody('<h2 id="alpha">Alpha</h2>');
    onrenderedProp()(body);
    await tick();
    await fireEvent.click(contents());
    body.innerHTML = '<h2 id="beta">Beta</h2>';
    onrenderedProp()(body);
    await tick();
    expect(screen.queryByRole("navigation", { name: "Contents" })).toBeNull();
    await fireEvent.click(contents());
    expect(screen.getByRole("link", { name: "Beta" })).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Alpha" })).toBeNull();
  });
});

describe("DocReviewSurface HTML docs", () => {
  beforeEach(() => {
    vi.mocked(RenderedMarkdownView).mockClear();
    vi.mocked(HtmlDocView).mockClear();
  });

  it("an HTML doc shows HtmlDocView, without Contents or Review", () => {
    renderSurface("pages/viz.html");

    expect(vi.mocked(HtmlDocView)).toHaveBeenCalledTimes(1);
    // Svelte 5 calls the component function as Component(anchor, props).
    const props = vi.mocked(HtmlDocView).mock.calls[0]![1] as Record<string, unknown>;
    expect(props["owner"]).toBe("local");
    expect(props["name"]).toBe("demo");
    expect(props["number"]).toBe(42);
    expect(props["path"]).toBe("pages/viz.html");
    expect(vi.mocked(RenderedMarkdownView)).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Contents" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Review \(/ })).toBeNull();
  });

  it("a markdown doc after an HTML doc shows the markdown view again", async () => {
    const { rerender } = renderSurface("pages/viz.html");
    expect(vi.mocked(HtmlDocView)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(RenderedMarkdownView)).not.toHaveBeenCalled();

    await rerender({ path: "docs/README.md" });

    expect(vi.mocked(RenderedMarkdownView)).toHaveBeenCalledTimes(1);
    const props = vi.mocked(RenderedMarkdownView).mock.calls[0]![1] as Record<string, unknown>;
    expect(props["path"]).toBe("docs/README.md");
    expect(screen.getByRole("button", { name: "Contents" })).toBeTruthy();
  });
});
