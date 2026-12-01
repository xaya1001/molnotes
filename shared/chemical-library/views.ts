import type { FigureCardPlan, FigureReference } from "./types.ts";

const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, item) =>
    item && typeof item === "object" && !Array.isArray(item)
      ? Object.fromEntries(
          Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : item,
  );

export const figureViewKey = (reference: FigureReference) =>
  stable({
    ref: reference.ref,
    variant: reference.variant,
    frame: reference.frame,
    numbers: reference.numbers,
    focus: reference.focus,
  });

export function figureCardPlan(
  attribute: (name: string) => string | null | undefined,
): FigureCardPlan {
  return {
    width: Number(attribute("data-card-width")),
    natural: Number(attribute("data-width")),
    height: Number(attribute("data-height")),
    scale: Number(attribute("data-scale")),
    rows: Number(attribute("data-rows")),
    oversizedFrame: attribute("data-oversized-frame") === "yes",
  };
}
