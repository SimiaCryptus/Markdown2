import { expect, test } from "@playwright/test";
import {
  DEMO_VAULT_PASSPHRASE,
  demoClick,
  demoType,
  installDemoCursor,
  setupEpisode,
  showIntroSplash,
  showOutroSplash,
  type EpisodeContext,
} from "../fixtures/demoHarness";

const NARRATION = {
  intro:
    "Opening a Markdown2 document grants nothing automatically. Encrypted sections, remote links, and corrupted payloads all stay sealed and visible as labelled cards.",
  inspect:
    "In the Resources tab, you can see the age-encrypted launch plan marked locked, the remote icon waiting for permission, and the corrupted attachment safely failed closed.",
  unlock:
    "Click Unlock on the encrypted card and enter the passphrase. Keys stay strictly in memory for this browser tab and never touch disk.",
  revealed:
    "The nested Markdown document decrypts live right inside the page, complete with its own headings and interactive milestone table.",
  remote:
    "Meanwhile, the linked icon still requires its own separate approval — unlocking one resource never grants permission to another.",
  forget:
    "Open Settings and click Forget keys to purge every key and grant from memory immediately. The confidential section seals right back into a locked card.",
} as const;

let ep: EpisodeContext | undefined;
let rawVideoPath: string | undefined;
let passed = false;

test.beforeAll(async () => {
  ep = await setupEpisode({
    slug: "05-trust-and-encryption",
    title: "Episode 5 — Trust Boundaries & Encrypted Sections",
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

test("Episode 5: Age encryption, per-resource consent, and Forget keys", async ({
  page,
}) => {
  if (!ep) throw new Error("Episode context not initialized");
  const { demo, narrator, appUrl } = ep;
  const paced = narrator.enabled;

  narrator.start();
  await installDemoCursor(page, paced);

  await showIntroSplash(page, narrator, {
    badge: "Episode 5",
    title: "Trust Boundaries & Encryption",
    subtitle:
      "In-file age encryption, per-resource remote consent, fail-closed errors, and one-click key clearing.",
    commands: ["encoding=\"base64 age\"", "Unlock…", "Forget keys", "Fail Closed"],
  });

  await page.goto(`${appUrl}?url=/demo-vault.md`);
  await expect(page.locator("#preview")).toContainText("Release Readiness Briefing");

  // Read view with Inspector open so locked/failed states are clear
  await demoClick(page, page.locator('[data-set-view="read"]'), false);
  await demoClick(page, page.locator("#tab-res"), false);

  await narrator.say(page, NARRATION.intro);
  await demo.capture(
    page,
    "01-sealed-document",
    "Document opened with encrypted section locked, remote resource gated, and corrupted resource failed closed.",
  );

  await narrator.say(page, NARRATION.inspect);

  const vaultCard = page
    .locator('md2-resource[title="Confidential Q4 Launch Plan"]')
    .first();
  await expect(vaultCard).toBeVisible();

  await narrator.speakDuring(page, NARRATION.unlock, async () => {
    const unlockBtn = page
      .locator("#res-list")
      .getByRole("button", { name: /Unlock Confidential Q4 Launch Plan/i })
      .first();
    await demoClick(page, unlockBtn, paced, 450);
    const unlockDlg = page.locator("#unlock");
    await expect(unlockDlg).toBeVisible();
    await demoType(
      page,
      unlockDlg.locator('input[name="key"]'),
      DEMO_VAULT_PASSPHRASE,
      paced,
      400,
    );
    await demoClick(
      page,
      unlockDlg.getByRole("button", { name: "Unlock" }),
      paced,
      450,
    );
    await expect(vaultCard).toContainText("Confidential Q4 Launch Plan");
    await expect(vaultCard).toContainText("Draft 0.3 Freeze");
  });

  await narrator.say(page, NARRATION.revealed);
  await demo.capture(
    page,
    "02-decrypted-section",
    "Nested Markdown2 document decrypted in memory, revealing its confidential milestone table.",
  );

  await narrator.speakDuring(page, NARRATION.remote, async () => {
    const badgeCard = page
      .locator('md2-resource[title="Project icon (linked resource)"]')
      .first();
    await badgeCard.scrollIntoViewIfNeeded();
    await expect(badgeCard).toBeVisible();
    const loadBtn = page
      .locator("#res-list")
      .getByRole("button", { name: /Unlock Project icon/i })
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
    await expect(badgeCard.locator("img")).toBeVisible();
  });
  await demo.capture(
    page,
    "03-remote-approved",
    "Linked SVG icon loaded after explicit per-resource consent.",
  );

  await narrator.speakDuring(page, NARRATION.forget, async () => {
    await vaultCard.scrollIntoViewIfNeeded();
    await demoClick(page, page.locator("#settings-btn"), paced, 400);
    await expect(page.locator("#settings-menu")).toBeVisible();
    await demoClick(
      page,
      page.locator("#settings-menu").getByRole("menuitem", { name: /Forget keys/i }),
      paced,
      450,
    );
    await expect(vaultCard).not.toContainText("Draft 0.3 Freeze");
    await expect(
      page
        .locator("#res-list")
        .getByRole("button", { name: /Unlock Confidential Q4 Launch Plan/i })
        .first(),
    ).toBeVisible();
  });
  await demo.capture(
    page,
    "04-keys-forgotten",
    "After clicking Forget keys, the confidential section immediately seals back into a locked card.",
  );

  await showOutroSplash(page, narrator);
});
