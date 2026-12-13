import { expect, test, type Frame, type Page } from "@playwright/test";

import { mockApi } from "./support/mockApi";

// The local worktree fixture's HTML docs (viz.html and dark.html in
// mockApi.ts).
const htmlDocRoute = "/pulls/local/myproject/7/doc?path=viz.html";
const darkDocRoute = "/pulls/local/myproject/7/doc?path=dark.html";
const frameSelector = "iframe.html-doc__frame";

test.beforeEach(async ({ page }) => {
  await mockApi(page);
});

// The doc's frame, to evaluate inside the page. Playwright can reach into
// a frame of any origin, so this works on the sandboxed page too.
async function docFrame(page: Page): Promise<Frame> {
  const handle = await page.locator(frameSelector).elementHandle();
  const frame = await handle?.contentFrame();
  if (!frame) throw new Error("the doc's frame has no content frame");
  return frame;
}

// The color of a blank spot near the doc frame's bottom-right corner, read
// from a screenshot. That's what the user sees, whatever mix of the page's
// canvas and the frame's own background produced it.
async function frameBlankColor(page: Page): Promise<number[]> {
  const png = await page.locator(frameSelector).screenshot();
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const x = Math.floor(img.width * 0.9);
    const y = Math.floor(img.height * 0.9);
    return Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3));
  }, png.toString("base64"));
}

test("an HTML doc opens as a live page in the doc panel", async ({ page }) => {
  await page.goto(htmlDocRoute);

  const doc = page.frameLocator(frameSelector);
  await expect(doc.locator("#status")).toHaveText("Script ran");
  await expect(page.locator(".doc-path")).toHaveText("viz.html");
  // A live page takes no comments, so there's no Contents or Review.
  await expect(page.locator(".doc-review")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Contents" })).toHaveCount(0);
  await expect(page.locator(".rmd-body")).toHaveCount(0);
});

test("an HTML doc runs sandboxed, cut off from middleman", async ({ page }) => {
  await page.goto(htmlDocRoute);

  await expect(page.locator(frameSelector)).toHaveAttribute("sandbox", "allow-scripts");
  await expect(page.frameLocator(frameSelector).locator("#status")).toHaveText("Script ran");
  const frame = await docFrame(page);
  const reach = await frame.evaluate(() => {
    const attempt = (read: () => unknown): string => {
      try {
        read();
        return "allowed";
      } catch {
        return "blocked";
      }
    };
    return {
      origin: self.origin,
      parentPage: attempt(() => window.parent.document.title),
      storage: attempt(() => window.localStorage.getItem("x")),
    };
  });
  expect(reach).toEqual({ origin: "null", parentPage: "blocked", storage: "blocked" });
});

test("an HTML doc's section links scroll the page, and Back scrolls it back", async ({ page }) => {
  await page.goto(htmlDocRoute);
  const doc = page.frameLocator(frameSelector);
  await expect(doc.locator("#status")).toHaveText("Script ran");
  const docUrl = page.url();
  const frame = await docFrame(page);

  await doc.getByRole("link", { name: "Jump to later" }).click();
  // Without the base the view appends, the link would load middleman into
  // the frame instead.
  await expect.poll(() => frame.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(doc.locator("#later")).toBeInViewport();
  expect(page.url()).toBe(docUrl);

  await page.evaluate(() => history.back());
  await expect.poll(() => frame.evaluate(() => window.scrollY)).toBe(0);
  expect(page.url()).toBe(docUrl);
  await expect(doc.locator("#status")).toHaveText("Script ran");
});

test("a page that sets no background shows on white, like a browser tab", async ({ page }) => {
  await page.goto(htmlDocRoute);
  await expect(page.frameLocator(frameSelector).locator("#status")).toHaveText("Script ran");

  expect(await frameBlankColor(page)).toEqual([255, 255, 255]);
});

test.describe("in the dark theme", () => {
  test.use({ colorScheme: "dark" });

  test("a dark page that sets no background shows on a dark canvas", async ({ page }) => {
    await page.goto(darkDocRoute);
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await expect(page.frameLocator(frameSelector).locator("#status")).toHaveText("Dark page");

    // The page's text is the dark scheme's light default, so a light
    // canvas behind it would leave it unreadable.
    const [r, g, b] = await frameBlankColor(page);
    expect(Math.max(r!, g!, b!)).toBeLessThan(100);
  });
});
