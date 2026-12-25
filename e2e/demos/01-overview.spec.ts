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
    "Welcome to Markdown2: ordinary Markdown plus one primitive — opaque, typed resources that declare their encoding and nest cleanly.",
  workspace:
    "In Split view, the Monaco source editor sits beside the live rendered page, with the inspector panel open on the right.",
  diagnostics:
    "Markdown2 never guesses content types. A near miss like image slash jpg triggers a clear diagnostic hint instead of a silent correction.",
  resources:
    "Switch to the Resources tab to inspect every resource in the document along with its declared type, encoding, and current trust state.",
  views:
    "Switch layouts in one click between Write, Split, and Read views, or press Control plus 1, 2, or 3.",
  welcomeTour:
    "Built-in interactive help pages open directly inside the reader as live Markdown2 documents you can explore and edit.",
  theme:
    "You can also switch the reader's color theme at any time from the toolbar without altering the document itself.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "01-overview",
    title: "Episode 1 — Workspace & Opaque Resources",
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

test("Episode 1: Workspace overview, diagnostics, and opaque resources", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 1",
    title: "Workspace & Opaque Resources",
    subtitle:
      "Ordinary Markdown plus one primitive: typed, nestable, fail-closed resources.",
    commands: ["Split View", "Diagnostics", "Resources", "Live Docs"],
  });

  await page.goto(appUrl);
  await expect(page.locator("#preview")).toBeVisible();
  await expect(page.locator("#preview")).toContainText(
    "Markdown2 is Markdown with typed, opaque resources.",
  );

  await narrator.say(page, NARRATION.intro);
  await demo.capture(
    page,
    "01-split-workspace",
    "Initial Markdown2 workspace in Split view with sample opaque resources.",
  );

  await narrator.say(page, NARRATION.workspace);

  await narrator.speakDuring(page, NARRATION.diagnostics, async () => {
    const editorLines = page.locator("#editor-host .monaco-editor .view-lines");
    await demoClick(page, editorLines, paced, 200);
    await page.keyboard.press("Control+End");
    await page.keyboard.insertText(
      '\n<<<PHOTO type="image/jpg" title="Near miss"\nplaceholder\nPHOTO\n',
    );
    await demoClick(page, page.locator("#tab-diag"), paced, 400);
    await expect(page.locator("#preview")).toContainText(
      "Did you mean image/jpeg?",
    );
    await expect(page.locator("#diag-list")).toBeVisible();
  });
  await demo.capture(
    page,
    "02-diagnostics-hint",
    "Diagnostics tab showing the near-miss hint for image/jpg -> image/jpeg.",
  );

  await narrator.speakDuring(page, NARRATION.resources, async () => {
    await demoClick(page, page.locator("#tab-res"), paced, 400);
    await expect(page.locator("#res-list")).toContainText("Logo");
  });
  await demo.capture(
    page,
    "03-resources-inspector",
    "Resources tab listing each embedded resource and its state.",
  );

  await narrator.speakDuring(page, NARRATION.views, async () => {
    await demoClick(
      page,
      page.locator('[data-set-view="read"]'),
      paced,
      500,
    );
    await expect(page.locator("body")).toHaveAttribute("data-view", "read");
    await narrator.pause(page, 600);
    await demoClick(
      page,
      page.locator('[data-set-view="split"]'),
      paced,
      500,
    );
    await expect(page.locator("body")).toHaveAttribute("data-view", "split");
  });

  await narrator.speakDuring(page, NARRATION.welcomeTour, async () => {
    await demoClick(page, page.locator("#about-btn"), paced, 400);
    await expect(page.locator("#about-menu")).toBeVisible();
    await demoClick(
      page,
      page.locator("#about-menu").getByRole("menuitem", { name: /Welcome/i }).first(),
      paced,
      450,
    );
    await expect(page.locator("#preview")).toContainText("This page is the tour");
    await demoClick(
      page,
      page.locator('[data-set-view="read"]'),
      paced,
      450,
    );
  });
  await demo.capture(
    page,
    "04-welcome-tour",
    "Interactive Welcome tour document opened from the built-in About menu.",
  );

  await narrator.speakDuring(page, NARRATION.theme, async () => {
    await demoClick(page, page.locator("#settings-btn"), paced, 400);
    await expect(page.locator("#settings-menu")).toBeVisible();
    await demoClick(
      page,
      page.locator("#settings-menu").getByRole("menuitem", { name: /Appearance/i }).first(),
      paced,
      450,
    );
    const dlg = page.locator("#user-css");
    await expect(dlg).toBeVisible();
    const darkOption = page
      .locator("#appearance-themes")
      .getByRole("radio")
      .nth(2);
    await demoClick(page, darkOption, paced, 450);
    await demoClick(page, dlg.getByRole("button", { name: "Cancel" }), paced, 350);
  });
  await demo.capture(
    page,
    "05-theme-switched",
    "Reader color theme switched from Settings → Appearance & Styles.",
  );

  await showOutroSplash(page, narrator);
});
