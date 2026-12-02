import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withPreviewServer } from "../../scripts/content/preview-server.ts";
import { test as base } from "./test.ts";

export { captureEvidence, expect } from "./test.ts";

export const test = base.extend<{}, { previewURL: string }>({
  previewURL: [
    async ({}, use) => {
      const directory = await mkdtemp(join(tmpdir(), "browser-preview-"));
      try {
        await withPreviewServer(directory, { entries: {}, uses: {} }, [], use);
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    },
    { scope: "worker" },
  ],
});
