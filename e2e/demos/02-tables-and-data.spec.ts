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
    "Markdown2 turns embedded CSV, TSV, and ordinary Markdown tables into live interactive data grids.",
  sort:
    "Click any column heading to sort. Numeric columns like Atomic mass sort numerically, and a second click reverses the order.",
  filter:
    "Type in the filter box above a table to narrow down matching rows instantly without modifying the underlying source.",
  columns:
    "Click Reset to restore all twenty rows at once, then sort alphabetically by Name with a single click.",
  linked:
    "Large datasets can live in a separate file with encoding set to URI. The resource stays locked until you grant explicit permission to load it.",
  loaded:
    "Once approved, the reader fetches the linked CSV file and renders it with the same interactive sorting and filtering controls.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "02-tables-and-data",
    title: "Episode 2 — Interactive Data Tables & Linked CSV",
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

test("Episode 2: Interactive CSV grids, filtering, and linked data", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 2",
    title: "Interactive Data Tables",
    subtitle:
      "Sort, filter, resize, and link CSV or TSV datasets directly inside Markdown.",
    commands: ["text/csv", "Sort & Filter", "Columns", "Linked URI"],
  });

  await page.goto(`${appUrl}?url=/docs/tables.md`);
  await expect(page.locator("#preview")).toContainText("Data tables");
  await expect(page.locator("#preview")).toContainText("Hydrogen");

  // Switch to Read view and collapse inspector so the data grid shines
  await demoClick(page, page.locator('[data-set-view="read"]'), false);
  await demoClick(page, page.locator("#inspector-toggle"), false);

  const elementsCard = page
    .locator('md2-resource[title="The first twenty elements"]')
    .first();
  await expect(elementsCard).toBeVisible();
  await elementsCard.scrollIntoViewIfNeeded();

  await narrator.say(page, NARRATION.intro);
  await demo.capture(
    page,
    "01-elements-grid",
    "Embedded CSV resource rendered as a live interactive data grid.",
  );

  await narrator.speakDuring(page, NARRATION.sort, async () => {
    const massHeader = elementsCard
      .locator("th", { hasText: "Atomic mass" })
      .first();
    await demoClick(page, massHeader, paced, 450);
    await narrator.pause(page, 400);
    await demoClick(page, massHeader, paced, 450);
  });
  await demo.capture(
    page,
    "02-sorted-descending",
    "Elements table sorted by Atomic mass in descending numeric order.",
  );

  await narrator.speakDuring(page, NARRATION.filter, async () => {
    const toolbar = elementsCard.locator("m2-grid-tools").first();
    await toolbar.scrollIntoViewIfNeeded();
    const box = await toolbar.boundingBox();
    if (!box) throw new Error("Grid toolbar not visible");
    const fx = box.x + 80;
    const fy = box.y + box.height / 2;
    if (paced) {
      await page.evaluate(
        ([cx, cy]) => (window as any).__demoCursorMove?.(cx, cy),
        [fx, fy],
      );
      await page.mouse.move(fx, fy, { steps: 10 });
      await page.waitForTimeout(220);
      await page.evaluate(
        ([cx, cy]) => (window as any).__demoCursorClick?.(cx, cy),
        [fx, fy],
      );
    }
    await page.mouse.click(fx, fy);
    await page.keyboard.type("Noble", { delay: paced ? 45 : 0 });
    await expect(elementsCard).toContainText("Helium");
    await expect(elementsCard).toContainText("Argon");
    await expect(elementsCard.locator("tbody tr:visible")).toHaveCount(3);
  });
  await demo.capture(
    page,
    "03-filtered-noble",
    "Table filtered live to show only the 3 Noble gas rows.",
  );

  await narrator.speakDuring(page, NARRATION.columns, async () => {
    // Clear filter and sort by Name to show restoring & re-sorting the full grid
    const toolbar = elementsCard.locator("m2-grid-tools").first();
    const box = await toolbar.boundingBox();
    if (box) {
      const rx = box.x + box.width - 36;
      const ry = box.y + box.height / 2;
      if (paced) {
        await page.evaluate(
          ([cx, cy]) => (window as any).__demoCursorMove?.(cx, cy),
          [rx, ry],
        );
        await page.mouse.move(rx, ry, { steps: 10 });
        await page.waitForTimeout(220);
        await page.evaluate(
          ([cx, cy]) => (window as any).__demoCursorClick?.(cx, cy),
          [rx, ry],
        );
      }
      await page.mouse.click(rx, ry);
    }
    await expect(elementsCard.locator("tbody tr:visible")).toHaveCount(20);
    await demoClick(
      page,
      elementsCard.locator("th", { hasText: "Name" }).first(),
      paced,
      400,
    );
  });

  const planetsCard = page
    .locator('md2-resource[title="The planets, from a separate file"]')
    .first();
  await planetsCard.scrollIntoViewIfNeeded();
  await expect(planetsCard).toBeVisible();

  await narrator.say(page, NARRATION.linked);
  await demo.capture(
    page,
    "04-linked-csv-locked",
    "Linked CSV resource (encoding=\"uri\") waiting for explicit user approval.",
  );

  await narrator.speakDuring(page, NARRATION.loaded, async () => {
    await demoClick(page, page.locator("#inspector-toggle"), paced, 350);
    await demoClick(page, page.locator("#tab-res"), paced, 350);
    const loadBtn = page
      .locator("#res-list")
      .getByRole("button", { name: /Unlock The planets/i })
      .first();
    await demoClick(page, loadBtn, paced, 450);
    const remoteDlg = page.locator("#remote");
    await expect(remoteDlg).toBeVisible();
    await demoClick(
      page,
      remoteDlg.getByRole("button", { name: "Load this one" }),
      paced,
      450,
    );
    await expect(planetsCard).toContainText("Mercury");
    await expect(planetsCard).toContainText("Neptune");
  });
  await demo.capture(
    page,
    "05-linked-csv-loaded",
    "Linked planets.csv fetched on demand and rendered as an interactive grid.",
  );

  await showOutroSplash(page, narrator);
});
