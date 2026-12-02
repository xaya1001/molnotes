import { readFileSync } from "node:fs";
import { captureEvidence, expect, test } from "./helpers/preview.ts";
import { parse } from "yaml";

// Every published kind of timeline and flow, at desktop and phone width:
// the preview page must find nothing a reader would trip over.
const gallery: {
  kind: "timeline" | "flow";
  caption: string;
  value: unknown;
}[] = parse(readFileSync("tests/fixtures/diagrams/gallery.yaml", "utf8"));

for (const [width, height] of [
  [1366, 900],
  [390, 844],
])
  test(`the figure gallery lays out without warnings at ${width}px`, async ({
    page,
    previewURL,
  }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(
      (figures) => {
        window.__previewFigures = figures;
      },
      gallery.map((f, i) => ({ ...f, where: `gallery ${i + 1}` })),
    );
    await page.goto(previewURL);
    await page.waitForFunction(() => window.__previewResult, null, {
      timeout: 60_000,
    });
    for (const [i] of gallery.entries()) {
      const preview = page.locator(`[data-preview="${i}"]`);
      await expect(preview).toBeVisible();
      await captureEvidence(
        preview,
        test.info().outputPath(`${String(i + 1).padStart(2, "0")}.png`),
      );
    }
    const result = await page.evaluate(() => window.__previewResult);
    expect(result!.filter((r) => r.warnings.length)).toEqual([]);
  });
