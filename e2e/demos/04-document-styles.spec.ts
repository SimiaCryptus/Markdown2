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
    "Markdown2 documents can carry ordinary CSS in stylesheet resources, giving readers named choices and toggles while keeping the reader in complete control.",
  tints:
    "In the Styles tab, this document offers a Page tint choice. Switching between Paper, Sepia, and Night updates the page immediately and remembers your preference by name.",
  summaryMode:
    "A single-member style group acts as a switch. Turning on Summary mode hides every detailed nested document in one click.",
  tabs:
    "Resources can also render as accessible tab groups, either from consecutive siblings or from top-level headings inside a single Markdown resource.",
  unstyled:
    "Press Control Shift U — or toggle Document styles in Settings — to strip every document stylesheet at once. The words and structure stay intact.",
  userStyles:
    "You can also open Appearance and Styles to choose a reader theme and write your own user CSS in Monaco that takes priority over every document.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "04-document-styles",
    title: "Episode 4 — Document Styles, Tabs & Reader Control",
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

test("Episode 4: Document stylesheets, style groups, tabs, and unstyled mode", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 4",
    title: "Document Styles & Reader Control",
    subtitle:
      "Scoped CSS choices, summary switches, accessible tabs, and one-click Unstyled mode.",
    commands: ["rel=\"stylesheet\"", "md2-group", "md2-tabs", "Unstyled"],
  });

  await page.goto(`${appUrl}?url=/docs/styles.md`);
  await expect(page.locator("#preview")).toContainText("Document styles");

  // Switch to Read view with Inspector open on Styles tab
  await demoClick(page, page.locator('[data-set-view="read"]'), false);
  await demoClick(page, page.locator("#tab-style"), false);
  await expect(page.locator("#style-controls")).toContainText("Page tint");

  await narrator.say(page, NARRATION.intro);
  await demo.capture(
    page,
    "01-styles-paper",
    "Document styles page in default Paper tint with the Styles inspector tab open.",
  );

  await narrator.speakDuring(page, NARRATION.tints, async () => {
    const sepia = page
      .locator("#style-controls label", { hasText: "Sepia" })
      .first();
    await demoClick(page, sepia, paced, 450);
    await narrator.pause(page, 600);
    const night = page
      .locator("#style-controls label", { hasText: "Night" })
      .first();
    await demoClick(page, night, paced, 450);
  });
  await demo.capture(
    page,
    "02-styles-night",
    "Page tint switched to Night via the document-offered style choice.",
  );

  await narrator.speakDuring(page, NARRATION.summaryMode, async () => {
    const detailsCard = page
      .locator('md2-resource[title="Details"]')
      .first();
    await detailsCard.scrollIntoViewIfNeeded();
    await expect(detailsCard).toBeVisible();
    const summaryToggle = page
      .locator("#style-controls label", { hasText: "Summary mode" })
      .first();
    await demoClick(page, summaryToggle, paced, 450);
    await expect(detailsCard).toBeHidden();
    await narrator.pause(page, 500);
    await demoClick(page, summaryToggle, paced, 450);
    await expect(detailsCard).toBeVisible();
  });
  await demo.capture(
    page,
    "03-summary-toggle",
    "Summary mode switch controlling visibility of detailed nested sections.",
  );

  await narrator.speakDuring(page, NARRATION.tabs, async () => {
    const tabsEl = page.locator("#preview md2-tabs").first();
    await tabsEl.scrollIntoViewIfNeeded();
    await expect(tabsEl).toBeVisible();
    const secondTab = tabsEl.locator('md2-tablist > button[role="tab"]').nth(1);
    await demoClick(page, secondTab, paced, 450);
    await narrator.pause(page, 400);
    const thirdTab = tabsEl.locator('md2-tablist > button[role="tab"]').nth(2);
    await demoClick(page, thirdTab, paced, 450);
  });
  await demo.capture(
    page,
    "04-tabbed-resources",
    "Interactive WAI-ARIA tab group generated from md2-tabs=\"true\".",
  );

  await narrator.speakDuring(page, NARRATION.unstyled, async () => {
    await page.keyboard.press("Control+Shift+U");
    await expect(page.locator("#style-state")).toHaveAttribute("data-off", "true");
    await narrator.pause(page, 600);
  });
  await demo.capture(
    page,
    "05-unstyled-mode",
    "Unstyled mode strips all document CSS while preserving all prose and structure.",
  );

  await narrator.speakDuring(page, NARRATION.userStyles, async () => {
    await page.keyboard.press("Control+Shift+U");
    await expect(page.locator("#style-state")).toHaveAttribute("data-off", "false");
    await demoClick(page, page.locator("#user-styles"), paced, 450);
    const dlg = page.locator("#user-css");
    await expect(dlg).toBeVisible();
    await expect(dlg.locator("#user-css-editor .monaco-editor")).toBeVisible();
    await narrator.pause(page, 700);
    await demoClick(
      page,
      dlg.getByRole("button", { name: "Cancel" }),
      paced,
      400,
    );
  });

  await showOutroSplash(page, narrator);
});
