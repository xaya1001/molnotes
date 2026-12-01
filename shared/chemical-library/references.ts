import { definePanels, panelReferences } from "../panels.ts";
import type { NoteDiagram } from "../notes-index.ts";
import { libraryDependencies, validateFigureReference } from "./contract.ts";
import type { FigureReference, Library } from "./types.ts";

/** Walk the figure slots used by publication and the reader, including nested data and panels. */
export function* contentFigureReferences(
  value: unknown,
  path: string,
): Generator<FigureReference> {
  if (Array.isArray(value)) {
    for (const item of value) yield* contentFigureReferences(item, path);
    return;
  }
  if (!value || typeof value !== "object") return;
  if ("type" in value && value.type === "panels") {
    const input = Object.fromEntries(
      Object.entries(value).filter(([key]) => key !== "type" && key !== "id"),
    );
    yield* contentFigureReferences(panelReferences(definePanels(input)), path);
    return;
  }
  if (
    ("type" in value && value.type === "figure-ref") ||
    ("ref" in value &&
      typeof value.ref === "string" &&
      /^(cmp|rxn|rte|mec|img|cnf|mku)_/.test(value.ref))
  ) {
    validateFigureReference(value);
    yield value;
    return;
  }
  if ("figure" in value && value.figure) {
    validateFigureReference(value.figure, path);
    yield* contentFigureReferences(
      { type: "figure-ref", ...value.figure },
      path,
    );
  }
  for (const [key, item] of Object.entries(value))
    if (key !== "figure") yield* contentFigureReferences(item, path);
}

export function noteFigureReferences(diagrams: NoteDiagram[] = []) {
  return diagrams.flatMap((diagram) =>
    diagram.kind === "library"
      ? [diagram.reference]
      : diagram.kind === "panels"
        ? panelReferences(diagram.panels)
        : [],
  );
}

export function figureLibrarySubset(library: Library, ids: string[]): Library {
  const subset: Library = {};
  function add(id: string) {
    if (subset[id]) return;
    subset[id] = library[id];
    libraryDependencies(library[id]).forEach(add);
  }
  ids.forEach(add);
  return subset;
}
