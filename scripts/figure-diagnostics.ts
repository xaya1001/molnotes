import type { FigureGeometry } from "../shared/chemical-library/geometry.ts";
import type { Diagnostic } from "../shared/chemical-library/types.ts";
import type { FigureStyle } from "../src/ui/library/scene-geometry.ts";
import { figureGeometryDiagnostics } from "../src/ui/library/geometry-diagnostics.ts";

/** The desktop proof and creation tools share one explicit viewport scale. */
export function figureDiagnosticScale(geometry: FigureGeometry, width = 1366) {
  return Math.max(
    geometry.minimumScale,
    Math.min(1, (width - 48) / geometry.width),
  );
}

export function diagnoseFigure(
  geometry: FigureGeometry,
  style: FigureStyle,
  width = 1366,
) {
  return figureGeometryDiagnostics(
    geometry,
    style,
    figureDiagnosticScale(geometry, width),
  );
}

export function diagnoseFigureLayouts(
  geometry: FigureGeometry,
  style: FigureStyle,
) {
  const diagnostics = diagnoseFigure(geometry, style);
  const cards = new Map<string, Diagnostic & { cardWidths: number[] }>();
  for (const plan of geometry.cardPlans ?? [])
    for (const diagnostic of figureGeometryDiagnostics(
      plan.geometry,
      style,
      plan.scale,
    )) {
      const key = JSON.stringify([
        diagnostic.code,
        diagnostic.object,
        [...diagnostic.elements].sort(),
      ]);
      const previous = cards.get(key);
      if (previous) {
        if (!previous.cardWidths.includes(plan.width))
          previous.cardWidths.push(plan.width);
      } else {
        cards.set(key, { ...diagnostic, cardWidths: [plan.width] });
      }
    }
  return [...diagnostics, ...cards.values()];
}
