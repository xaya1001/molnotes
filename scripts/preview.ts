import { panelReferences, type Panels } from "../shared/panels.ts";
// Renders the figures of content units as a reader will see them, without
// publishing: timelines, flows, panels and structures from the content directory,
// drawn by this checkout's components at desktop and phone width. Prints
// where each screenshot went, the layout warnings the page found and the
// structures whose drawing stacks atoms or bonds.
//
//   npm run content:preview -- notes/<dir>[/<slug>] | sites/<slug> ...
import { mkdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { chromium } from "playwright";
import { moleculeToolkit } from "../shared/molecule-toolkit.ts";
import {
  topicFigures,
  type PreviewNote,
  type PreviewRequest,
  type PreviewFigure as Figure,
} from "../shared/content-preview.ts";
import { prepareFigureViews } from "./content/figure-build.ts";
import type {
  FigureReference,
  LibrarySnapshot,
} from "../shared/chemical-library/types.ts";
import { previewNotes } from "./content/notes-preview.ts";
import { readChemicalLibrary } from "./content/chemical-library.ts";
import { compileUnit } from "./content/compile-unit.ts";
import { inspectRequest } from "./content/requests.ts";
import { parseSiteManifest } from "../shared/site-catalog.ts";
import { layoutProblems } from "../shared/molecule-layout.ts";
import { setting } from "../shared/settings.ts";
import { withPreviewServer } from "./content/preview-server.ts";
import { previewCacheRoot, previewOutput } from "./content/preview-cache.ts";

const content = setting("MOLNOTES_CONTENT_DIR");
const library = await readChemicalLibrary(content);
const cache = previewCacheRoot();
const builds = join(cache, "preview-build");
const widths = [
  [1366, 900],
  [390, 844],
];
async function unitFigures(unit: string, errors: string[]) {
  const [kind, slug] = unit.split("/");
  if (kind === "sites" && slug) {
    const siteUnit = `sites/${slug}`;
    const file = `sites/${slug}/content.json`;
    const source = JSON.parse(await readFile(join(content, file), "utf8"));
    const site = parseSiteManifest(
      slug,
      JSON.parse(await readFile(join(content, siteUnit, "site.json"), "utf8")),
    );
    const requests: Figure[] = [];
    const common = {
      root: content,
      unit: siteUnit,
      authored: source,
      group: site.group,
      library: library.entries,
      onRequest: async (source: string, file: string, line: number) => {
        const value: PreviewRequest = {
          ...(await inspectRequest(source, file, line)),
          id: `preview-${file.replaceAll("/", "--").replace(".md", "")}-${line}`,
        };
        requests.push({
          kind: "request",
          where: `${file}:${line}`,
          value,
          caption: value.caption,
        });
      },
    };
    const selection = unit.slice(siteUnit.length + 1);
    const compiled = selection
      ? await compileUnit({
          ...common,
          kind: "chapter",
          chapter: selection.startsWith("content.json#")
            ? selection.slice(13)
            : selection,
        })
      : await compileUnit({ ...common, kind: "site" });
    const topic =
      "content" in compiled
        ? compiled.content
        : { chapters: [compiled.chapter], data: compiled.data };
    return [...topicFigures(topic, file, errors, library.entries), ...requests];
  }
  if (kind === "notes" && slug) {
    const { previews, assets } = await previewNotes(
      content,
      unit,
      library.entries,
    );
    library.assets.push(...assets);
    return previews.map((value): Figure => ({
      kind: "note",
      where: `${value.note.path.slice(1)}.md`,
      value,
      caption: "",
    }));
  }
  throw new Error(
    `${unit}: expected notes/<dir>, notes/<dir>/<slug> or sites/<slug>`,
  );
}

const units = process.argv.slice(2);
if (!units.length) {
  console.error(
    "Usage: npm run content:preview -- notes/<dir>[/<slug>] | sites/<slug> ...",
  );
  process.exit(1);
}
const errors: string[] = [];
const figures: Figure[] = [];
for (const unit of units) figures.push(...(await unitFigures(unit, errors)));
for (const error of errors) console.error(error);
if (!figures.length) {
  console.log("没有可预览的时间线、流程图、分格图或结构式。");
  process.exit(errors.length ? 1 : 0);
}
const out = previewOutput(cache, units);
const prepared = await prepareFigureViews(
  library.entries,
  figures.flatMap((figure) =>
    figure.kind === "library"
      ? [figure.value as FigureReference]
      : figure.kind === "panels"
        ? panelReferences(figure.value as Panels)
        : figure.kind === "note"
          ? ((figure.value as PreviewNote).note.diagrams ?? []).flatMap(
              (diagram) =>
                diagram.kind === "library"
                  ? [diagram.reference]
                  : diagram.kind === "panels"
                    ? panelReferences(diagram.panels)
                    : [],
            )
          : [],
  ),
  content,
);
library.assets.push(...prepared.assets);
const snapshot: LibrarySnapshot = {
  entries: library.entries,
  uses: {},
  renders: prepared.renders,
};
const report = figures.map((figure) => ({
  ...figure,
  shots: [] as string[],
  warnings: [] as string[],
}));
await withPreviewServer(builds, snapshot, library.assets, async (url) => {
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });
  await render(url);
});

async function render(url: string) {
  const browser = await chromium.launch();
  try {
    for (const [width, height] of widths) {
      const page = await browser.newPage({
        viewport: { width, height },
        reducedMotion: "reduce",
      });
      await page.addInitScript(
        ({ figures, snapshot }) => {
          window.__previewFigures = figures;
          window.__previewLibrary = snapshot;
        },
        { figures, snapshot },
      );
      await page.goto(url);
      await page.waitForFunction(() => window.__previewResult, null, {
        timeout: 90_000,
      });
      // The wait above returned once the page set its result.
      const result = (await page.evaluate(() => window.__previewResult))!;
      for (const [i, entry] of report.entries()) {
        const shot = join(
          out,
          `${String(i + 1).padStart(2, "0")}-${width}.png`,
        );
        await page.locator(`[data-preview="${i}"]`).screenshot({ path: shot });
        entry.shots.push(shot);
        for (const warning of result[i].warnings)
          entry.warnings.push(`${width}px：${warning}`);
        for (const error of result[i].errors ?? []) {
          const message = `${entry.where} ${width}px: ${error}`;
          errors.push(message);
          console.error(message);
        }
      }
      if (figures.some((figure) => figure.kind === "note")) {
        const shot = join(out, `page-${width}.png`);
        await page.screenshot({ path: shot, fullPage: true });
        console.log(shot);
      }
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
const toolkit = await moleculeToolkit();
for (const entry of report) {
  const molecules =
    entry.kind === "note"
      ? (entry.value as PreviewNote).note.molecules.flatMap(
          (row) => row.molecules,
        )
      : entry.kind === "molecule"
        ? (entry.value as { smiles: string }[])
        : [];
  molecules.forEach(({ smiles }: { smiles: string }, k: number) => {
    // A SMILES RDKit cannot read already shows as a render failure above.
    const mol = toolkit.get_mol(smiles);
    if (!mol) return;
    mol.delete();
    const problems = layoutProblems(toolkit, smiles);
    if (problems.length)
      entry.warnings.push(
        `第 ${k + 1} 个结构：${problems.join("，")}；用 npm run molecule:layout 生成坐标`,
      );
  });
}
let warned = 0;
for (const [i, entry] of report.entries()) {
  console.log(`\n${i + 1}. ${entry.kind}  ${entry.where}`);
  for (const shot of entry.shots) console.log(`   ${shot}`);
  for (const warning of entry.warnings) console.log(`   ⚠ ${warning}`);
  if (entry.warnings.length) warned++;
}
console.log(
  `\n${report.length} 张图，${warned} 张有版面警告${errors.length ? `，${errors.length} 处写法错误` : ""}。`,
);
process.exit(errors.length ? 1 : 0);
