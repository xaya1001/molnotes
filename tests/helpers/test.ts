import { test as base, type Page, type Locator } from "@playwright/test";
export * from "@playwright/test";

export const prInteractionMatrix = process.env.MOLNOTES_E2E_MATRIX === "pr";

// Each worker talks to its own server and records file.
export const test = base.extend({
  baseURL: async ({}, use, testInfo) => {
    const port =
      process.env.TEST_SERVER_PORTS!.split(",")[testInfo.parallelIndex];
    await use(`http://127.0.0.1:${port}/`);
  },
});

/** Save manual evidence on request. Playwright handles failure screenshots. */
export async function captureEvidence(target: Page | Locator, path: string) {
  if (process.env.MOLNOTES_CAPTURE_EVIDENCE === "1")
    await target.screenshot({ path });
}
