import type {
  FigureReference,
  PageLibrary,
} from "../../../shared/chemical-library/types.ts";
import { figureViewKey } from "../../../shared/chemical-library/views.ts";
import type { InjectionKey } from "vue";

export const lazyFiguresKey: InjectionKey<boolean> = Symbol("lazy-figures");

export function snapshotRender(
  library: PageLibrary,
  reference: FigureReference,
) {
  return library.renders?.[figureViewKey(reference)];
}

/** Mount a fresh DOM tree for each consumer of the published artwork. */
export async function snapshotSvg(
  library: PageLibrary,
  reference: FigureReference,
  signal?: AbortSignal,
) {
  const render = snapshotRender(library, reference);
  if (!render) throw new Error(`Missing published figure ${reference.ref}`);
  const response = await fetch(render.asset, { signal });
  if (!response.ok)
    throw new Error(
      `Unable to load figure ${reference.ref}: ${response.status}`,
    );
  const document = new DOMParser().parseFromString(
    await response.text(),
    "image/svg+xml",
  );
  const svg = document.documentElement;
  if (!(svg instanceof SVGSVGElement) || document.querySelector("parsererror"))
    throw new Error(`Invalid figure SVG ${reference.ref}`);
  return { ...render, svg };
}
