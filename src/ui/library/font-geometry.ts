import { create, type Font } from "fontkit";
import type { Point } from "../../../shared/chemical-library/types.ts";
import type {
  FigureBox,
  FigureGlyph,
  FigureNode,
  FigureTextRun,
} from "../../../shared/chemical-library/geometry.ts";
import { identityMatrix, transformBox, unionBoxes } from "./geometry-math.ts";
import { pathBox } from "./path-geometry.ts";
import { plainPaint } from "./geometry-tree.ts";

export interface FigureFont {
  id: string;
  font: Font;
}
/** Adapters own font loading; shaping itself has no I/O or DOM dependency. */
export type FigureFontResolver = (
  run: FigureTextRun,
  character: string,
) => FigureFont;

export function decodeFigureFont(bytes: Parameters<typeof create>[0]): Font {
  const font = create(bytes);
  if (!("layout" in font)) throw new Error("Expected a single figure font");
  return font;
}

/** SVG line metrics at the desktop design scale. */
export function figureTextMetrics(font: Font, size: number) {
  const ascent = Math.round((font.ascent * size) / font.unitsPerEm),
    descent = -Math.round((-font.descent * size) / font.unitsPerEm);
  return {
    ascent,
    descent,
    height: ascent - descent,
    central: (ascent + descent) / 2,
  };
}

const glyphOutlineCache = new Map<
  string,
  { path: string; bbox: FigureBox | null }
>();
function glyphOutline(
  faceId: string,
  glyph: {
    id: number;
    path: {
      toSVG(): string;
      bbox: { minX: number; minY: number; maxX: number; maxY: number };
    };
  },
) {
  const key = `${faceId}:${glyph.id}`;
  let cached = glyphOutlineCache.get(key);
  if (!cached) {
    const path = glyph.path.toSVG();
    const b = path ? glyph.path.bbox : null;
    cached = {
      path,
      bbox: b
        ? {
            x: b.minX,
            y: b.minY,
            width: b.maxX - b.minX,
            height: b.maxY - b.minY,
          }
        : null,
    };
    glyphOutlineCache.set(key, cached);
  }
  return cached;
}

// The figure fonts lack a single-electron transfer glyph.
const transferPath =
  "M0.04 .17 Q.70 1.23 1.47 .27 L1.54 .16 L1.53 .70 L1.34 .48 Q.70 1.04 .12 .12 Z";
const transferBounds = pathBox(transferPath);

export function shapeFigureText(
  runs: FigureTextRun[],
  resolve: FigureFontResolver,
  at: Point,
  anchor: "start" | "middle" | "end" = "middle",
  baseline: "alphabetic" | "central" = "central",
): Extract<FigureNode, { kind: "text" }> {
  const glyphs: FigureGlyph[] = [];
  const boxes: FigureBox[] = [];
  const inks: (FigureBox | null)[] = [];
  let cursor = 0;
  const first = runs[0];
  const primary = first && resolve(first, "A").font;
  const central =
    primary && baseline === "central"
      ? figureTextMetrics(primary, first.size).central
      : 0;
  for (const run of runs) {
    const line = figureTextMetrics(resolve(run, "A").font, run.size);
    const chunks: { face: FigureFont | null; text: string }[] = [];
    for (const character of run.text) {
      if (character === "⇀") {
        chunks.push({ face: null, text: character });
        continue;
      }
      const face = resolve(run, character);
      const previous = chunks.at(-1);
      if (previous?.face?.id === face.id) previous.text += character;
      else chunks.push({ face, text: character });
    }
    for (const { face, text } of chunks) {
      const y = at.y + central + run.shift;
      if (!face) {
        // The half head denotes transfer of one electron between named species.
        const transform: FigureGlyph["transform"] = [
          run.size,
          0,
          0,
          -run.size,
          at.x + cursor,
          y,
        ];
        glyphs.push({
          font: "chemical-symbols",
          glyph: 0x21c0,
          path: transferPath,
          transform,
        });
        inks.push(transformBox(transferBounds, transform));
        boxes.push({
          x: at.x + cursor,
          y: y - line.ascent,
          width: 1.62 * run.size,
          height: line.height,
        });
        cursor += 1.62 * run.size;
        continue;
      }
      const scale = run.size / face.font.unitsPerEm;
      const shaped = face.font.layout(text);
      const start = cursor;
      let vertical = 0;
      shaped.glyphs.forEach((glyph, index) => {
        const position = shaped.positions[index];
        const transform: FigureGlyph["transform"] = [
          scale,
          0,
          0,
          -scale,
          at.x + cursor + position.xOffset * scale,
          y - vertical - position.yOffset * scale,
        ];
        const { path, bbox } = glyphOutline(face.id, glyph);
        glyphs.push({ font: face.id, glyph: glyph.id, path, transform });
        if (bbox) inks.push(transformBox(bbox, transform));
        cursor += position.xAdvance * scale;
        vertical += position.yAdvance * scale;
      });
      boxes.push({
        x: at.x + start,
        y: y - line.ascent,
        width: cursor - start,
        height: line.height,
      });
    }
  }
  const dx = anchor === "middle" ? -cursor / 2 : anchor === "end" ? -cursor : 0;
  for (const glyph of glyphs) glyph.transform[4] += dx;
  const shifted = (box: FigureBox | null) => box && { ...box, x: box.x + dx };
  return {
    kind: "text",
    attributes: {},
    transform: identityMatrix(),
    paint: plainPaint(),
    text: runs.map((run) => run.text).join(""),
    position: { ...at },
    fontSize: first?.size ?? 0,
    anchor,
    baseline,
    runs,
    advance: cursor,
    glyphs,
    bounds: shifted(unionBoxes(boxes)),
    inkBounds: shifted(unionBoxes(inks)),
  };
}
