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
    "Technical documents need more than prose. Markdown2 renders syntax-highlighted code, diagrams, mathematics, and interactive charts completely offline.",
  mermaid:
    "Mermaid sequence diagrams and flowcharts render inside isolated sandboxed frames from either fenced blocks or typed resources.",
  graphviz:
    "Graphviz graphs compile locally in WebAssembly, and WaveDrom draws hardware timing diagrams right beside your text.",
  math:
    "TeX and MathML expressions typeset cleanly with MathJax, keeping source readable even in plain text editors.",
  chartsIntro:
    "For data visualization, Plotly and Vega-Lite are built directly into the reader and driven by inline JSON resources.",
  plotly:
    "Plotly draws bar charts, multi-series line plots, and interactive 3D surfaces with zero network requests.",
  vegalite:
    "Vega-Lite builds charts from a declarative grammar of graphics, keeping the data and specification together in one portable file.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "03-diagrams-and-charts",
    title: "Episode 3 — Diagrams, Math & Interactive Charts",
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

test("Episode 3: Offline diagrams, math, Plotly, and Vega-Lite charts", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 3",
    title: "Diagrams, Math & Charts",
    subtitle:
      "Mermaid, Graphviz, WaveDrom, MathJax, Plotly, and Vega-Lite — all offline in isolated sandboxes.",
    commands: ["Mermaid", "Graphviz", "MathJax", "Plotly", "Vega-Lite"],
  });

  await page.goto(`${appUrl}?url=/docs/developer.md`);
  await expect(page.locator("#preview")).toContainText("Developer features");

  // Maximize reading space
  await demoClick(page, page.locator('[data-set-view="read"]'), false);
  await demoClick(page, page.locator("#inspector-toggle"), false);

  await narrator.say(page, NARRATION.intro);
  await demo.capture(
    page,
    "01-developer-overview",
    "Developer features overview with handler table and syntax-highlighted code.",
  );

  await narrator.speakDuring(page, NARRATION.mermaid, async () => {
    const mermaidHeading = page
      .locator("#preview h2", { hasText: "Diagrams with Mermaid" })
      .first();
    await mermaidHeading.scrollIntoViewIfNeeded();
    await narrator.pause(page, 1200);
  });
  await demo.capture(
    page,
    "02-mermaid-diagram",
    "Mermaid sequence diagram rendered in an isolated sandboxed frame.",
  );

  await narrator.speakDuring(page, NARRATION.graphviz, async () => {
    const gvHeading = page
      .locator("#preview h2", { hasText: /Graphviz/i })
      .first();
    await gvHeading.scrollIntoViewIfNeeded();
    await narrator.pause(page, 1000);
  });
  await demo.capture(
    page,
    "03-graphviz-wasm",
    "Graphviz diagram compiled locally in WebAssembly.",
  );

  await narrator.speakDuring(page, NARRATION.math, async () => {
    const mathHeading = page
      .locator("#preview h2", { hasText: /Math/i })
      .first();
    await mathHeading.scrollIntoViewIfNeeded();
    await narrator.pause(page, 800);
  });
  await demo.capture(
    page,
    "04-mathjax-equations",
    "TeX and MathML equations typeset with MathJax.",
  );

  // Navigate to the built-in Charts documentation page
  await narrator.speakDuring(page, NARRATION.chartsIntro, async () => {
    await page.goto(`${appUrl}?url=/docs/charts.md`);
    await expect(page.locator("#preview")).toContainText("Planet diameters");
    await narrator.pause(page, 1000);
  });

  await narrator.speakDuring(page, NARRATION.plotly, async () => {
    const diameters = page
      .locator('md2-resource[title="Planet diameters"]')
      .first();
    await diameters.scrollIntoViewIfNeeded();
    await narrator.pause(page, 1000);
  });
  await demo.capture(
    page,
    "05-plotly-bar-chart",
    "Interactive Plotly bar chart rendered from inline JSON resource.",
  );

  await narrator.speakDuring(page, NARRATION.vegalite, async () => {
    const vlHeading = page
      .locator("#preview h2", { hasText: /Vega-Lite/i })
      .first();
    await vlHeading.scrollIntoViewIfNeeded();
    await narrator.pause(page, 1200);
  });
  await demo.capture(
    page,
    "06-vegalite-chart",
    "Vega-Lite chart built from an embedded JSON specification.",
  );

  await showOutroSplash(page, narrator);
});
