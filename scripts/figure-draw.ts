import { drawnArrows } from "../shared/chemical-library/figure-layout.ts";
import { readFile, mkdir, readdir, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { parse } from "yaml";
import { compileFigure, figureKey } from "./figure-scene.ts";
import { loadFigureStyle } from "./figure-route.ts";
import { prepareLibraryFigure } from "./figure-preparation.ts";
import { geometrySvg } from "../src/ui/library/geometry-tree.ts";
import {
  diagnosticMarksLayer,
  withDiagnosticMarks,
} from "../src/ui/library/diagnostic-marks.ts";
import {
  diagnoseFigureLayouts,
  figureDiagnosticScale,
} from "./figure-diagnostics.ts";
import { isObject } from "../shared/json.ts";
import type {
  Diagnostic,
  FigureReference,
  Library,
} from "../shared/chemical-library/types.ts";

export function figureViews(
  library: Library,
  reference: FigureReference,
): FigureReference[] {
  const entry = library[reference.ref];
  if (entry.kind !== "figure" || reference.frame) return [reference];
  const views = Object.keys(entry.views).map((frame) => ({
    ...reference,
    frame,
  }));
  return drawnArrows(entry.graph).length || !views.length
    ? [reference, ...views]
    : views;
}

export function diagnosticLine(
  location: string,
  reference: FigureReference,
  diagnostic: Diagnostic,
) {
  const widths = diagnostic.cardWidths?.map((width) => `${width}px`).join(", ");
  return `${location}${reference.frame ? ` [${reference.frame}]` : ""}${reference.variant ? ` [variant ${reference.variant}]` : ""}${widths ? ` [cards ${widths}]` : ""}: ${diagnostic.code} ${diagnostic.message} (${diagnostic.elements.join(", ")})`;
}

export async function* drawFigure(
  library: Library,
  reference: FigureReference,
  drawOptions: { marks?: boolean } = {},
) {
  const style = await loadFigureStyle();
  for (const view of figureViews(library, reference)) {
    const geometry = await prepareLibraryFigure(library, view, style);
    const diagnostics = diagnoseFigureLayouts(geometry, style);
    const rawSvg = geometrySvg(geometry);
    const svg =
      drawOptions.marks && diagnostics.length
        ? withDiagnosticMarks(
            rawSvg,
            diagnosticMarksLayer(geometry, diagnostics, {
              scale: figureDiagnosticScale(geometry),
            }),
          )
        : rawSvg;
    yield {
      reference: view,
      svg,
      diagnostics,
    };
  }
}

export async function compileFigureFile(source: string) {
  const value: unknown = parse(await readFile(source, "utf8"));
  const single =
    typeof value === "string"
      ? { smiles: value }
      : isObject(value) &&
          value.kind === undefined &&
          ("smiles" in value || "template" in value)
        ? value
        : undefined;
  return compileFigure(
    single
      ? {
          kind: "scheme",
          states: {
            single: { compounds: { structure: { label: "", ...single } } },
          },
          arrows: {},
        }
      : value,
    {},
    figureKey(resolve(source)),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const args = process.argv.slice(2),
    outIndex = args.indexOf("--out"),
    out = outIndex < 0 ? undefined : args[outIndex + 1],
    marks = args.includes("--marks"),
    source = args.find(
      (arg, index) => !arg.startsWith("--") && index !== outIndex + 1,
    );
  if (!source || outIndex < 0 || !out)
    throw new Error(
      "Usage: npm run figure:draw -- <figure.yaml> --out <directory|file.svg> [--marks]",
    );
  const compiled = await compileFigureFile(source);
  const file = out.endsWith(".svg");
  const directory = file ? dirname(out) : out;
  const name = file ? basename(out, ".svg") : basename(source, extname(source));
  const marker = `<!-- figure-draw: ${figureKey(name)} -->\n`;
  for (const warning of compiled.warnings)
    console.error(`${source}: ${warning}`);
  const drawings = [];
  for await (const rendered of drawFigure(
    compiled.entries,
    compiled.reference,
    { marks },
  )) {
    drawings.push(rendered);
    for (const diagnostic of rendered.diagnostics)
      console.error(diagnosticLine(source, rendered.reference, diagnostic));
  }
  await mkdir(directory, { recursive: true });
  const current = new Set<string>();
  for (const [index, { svg }] of drawings.entries()) {
    const suffix = drawings.length > 1 ? `-${index + 1}` : "";
    const filename = name + suffix + ".svg";
    const target = join(directory, filename);
    await writeFile(target, marker + svg);
    current.add(filename);
    console.log(target);
  }
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (!entry.isFile() || current.has(entry.name)) continue;
    if (
      entry.name !== name + ".svg" &&
      !(
        entry.name.startsWith(name + "-") &&
        /^\d+\.svg$/.test(entry.name.slice(name.length + 1))
      )
    )
      continue;
    const target = join(directory, entry.name);
    if ((await readFile(target, "utf8")).startsWith(marker))
      await unlink(target);
  }
}
