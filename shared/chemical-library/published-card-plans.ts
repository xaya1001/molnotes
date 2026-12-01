import { figureCardPlan } from "./views.ts";

/** Read only the layout attributes from the published SVG, skipping all drawing paths. */
export function publishedCardPlans(svg: Buffer) {
  const plans = [];
  const attribute = ' data-card-width="';
  let offset = svg.indexOf(attribute);
  while (offset !== -1) {
    const start = svg.lastIndexOf("<", offset);
    const end = svg.indexOf(">", offset);
    if (end === -1) throw new Error("Incomplete SVG card plan");
    const tag = svg.toString("utf8", start, end);
    const attributes = Object.fromEntries(
      Array.from(
        tag.matchAll(/ (data-[\w-]+)="([^"]+)"/g),
        ([, key, value]) => [key, value],
      ),
    );
    plans.push(figureCardPlan((name) => attributes[name]));
    offset = svg.indexOf(attribute, end + 1);
  }
  return plans;
}
