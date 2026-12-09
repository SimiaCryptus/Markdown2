import { expect, test } from "@playwright/test";
import {
  demoClick,
  installDemoCursor,
  setupEpisode,
  showIntroSplash,
  showOutroSplash,
  type EpisodeContext,
} from "../fixtures/demoHarness";

const NARRATION = {
  intro:
    "Markdown2 now supports peer document reviews with portable JSON exchange, plus a local collection of sandboxed Greasemonkey-style display scripts managed from Settings.",
  reviewImport:
    "In the Review tab, you can import a peer's review JSON file, jump straight to anchored quotes, and optionally embed the review directly into the document.",
  scriptsManager:
    "Open Settings and choose Display Scripts to manage your local collection in a dedicated Monaco JavaScript editor, install starter recipes, and reorder or toggle scripts safely.",
  scriptsApplied:
    "Once enabled, sandboxed display scripts enhance the rendered page automatically while staying strictly isolated from your keys and settings.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "06-reviews-and-scripts",
    title: "Episode 6 — Document Reviews & Local Display Scripts",
    narrationLines: Object.values(NARRATION),
  });
});

test.beforeEach(({}, testInfo) => {
  ep?.demo.startSection(testInfo.title);
});

test.afterEach(async ({ page }, testInfo) => {
  const video = page.video();
  if (video) {
    rawVideoPath = await video.path();
  }
  passed = testInfo.status === "passed";
  ep?.demo.endSection(passed ? "passed" : "failed", testInfo.duration);
});

test.afterAll(async () => {
  await ep?.stopAll(passed, rawVideoPath);
});

test("Episode 6: Peer JSON reviews, Display Scripts Manager, and clean inspector layout", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 6",
    title: "Reviews & Display Scripts",
    subtitle:
      "Portable peer JSON reviews, in-document review blocks, and sandboxed local display scripts.",
    commands: ["rel=\"review\"", ".m2review.json", "Display Scripts…", "==Markdown2Script=="],
  });

  await page.goto(`${appUrl}?url=/docs/guide.md`);
  await expect(page.locator("#preview")).toContainText("Markdown2");

  // Verify the 5-tab inspector never triggers whole-page horizontal scrolling
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth > window.innerWidth,
  );
  expect(overflow).toBe(false);

  await demoClick(page, page.locator("#tab-review"), paced, 400);
  await narrator.say(page, NARRATION.intro);

  // Import a peer .m2review.json file directly into the Review tab
  const peerReview = {
    schema: "markdown2.review/1",
    reviewId: "rev-peer-demo",
    reviewer: "Alice",
    createdAt: "2026-12-09T17:00:00Z",
    documentSha256: "",
    verdict: "commented",
    threads: [
      {
        id: "th-demo-1",
        kind: "comment",
        status: "open",
        anchor: {
          quote: { exact: "Markdown2" },
        },
        comments: [
          {
            id: "c-demo-1",
            author: "Alice",
            createdAt: "2026-12-09T17:01:00Z",
            body: "Clear introduction — ready for peer sign-off!",
          },
        ],
      },
    ],
  };

  await narrator.speakDuring(page, NARRATION.reviewImport, async () => {
    await page.locator("#review-file-input").setInputFiles({
      name: "alice.m2review.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(peerReview, null, 2)),
    });
    await expect(page.locator("#review-list")).toContainText("Alice");
    await expect(page.locator("#review-list")).toContainText("Clear introduction");
    await expect(page.locator("#review-count")).toHaveText("1");
  });
  await demo.capture(
    page,
    "01-peer-review-imported",
    "Peer review imported from alice.m2review.json and displayed in the Review inspector tab.",
  );

  // Open Settings -> Display Scripts... and install Reading Time Badge starter recipe
  await narrator.speakDuring(page, NARRATION.scriptsManager, async () => {
    await demoClick(page, page.locator("#settings-btn"), paced, 400);
    await expect(page.locator("#settings-menu")).toBeVisible();
    await demoClick(
      page,
      page.locator("#settings-menu").getByRole("menuitem", { name: /Display Scripts/i }),
      paced,
      450,
    );
    const mgrDlg = page.locator("#scripts-manager-dlg");
    await expect(mgrDlg).toBeVisible();
    await expect(mgrDlg.locator("#mgr-editor-host .monaco-editor")).toBeVisible();

    const installBtn = mgrDlg
      .locator("#mgr-starters .script-card", { hasText: "Reading Time Badge" })
      .getByRole("button")
      .first();
    await demoClick(page, installBtn, paced, 450);
    await expect(mgrDlg.locator("#mgr-list")).toContainText("Reading Time Badge");
    await demo.capture(
      page,
      "02-scripts-manager",
      "Display Scripts Manager modal with Monaco JavaScript editor and starter recipes.",
    );
    await demoClick(page, mgrDlg.locator("#mgr-close"), paced, 400);
  });

  await narrator.speakDuring(page, NARRATION.scriptsApplied, async () => {
    await expect(page.locator("#preview .m2-us-readtime")).toBeVisible();
    await narrator.pause(page, 600);
  });
  await demo.capture(
    page,
    "03-script-applied",
    "Sandboxed Reading Time Badge script applied to the rendered document.",
  );

  await showOutroSplash(page, narrator);
});
