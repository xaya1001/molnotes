import { test as base } from "./test.ts";

export { captureEvidence, expect } from "./test.ts";

export const test = base.extend<{}, { previewURL: string }>({
  previewURL: [
    async ({}, use) => {
      const port = process.env.TEST_SERVER_PORTS!.split(",").at(-1);
      const response = await fetch(`http://127.0.0.1:${port}/`);
      const url = await response.text();
      if (!response.ok) throw new Error(url);
      await use(url);
    },
    { scope: "worker" },
  ],
});
