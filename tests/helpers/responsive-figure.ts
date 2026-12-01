import { sha256 } from "../../shared/assets.ts";
import type { Figure } from "../../shared/chemical-library/types.ts";

export const wideFigure: Figure = {
  id: "rxn_wide",
  kind: "figure",
  title: "Wide sample",
  sources: [],
  views: {},
  graph: { states: {}, arrows: {} },
};

export const wideSvg =
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="100">
  <path d="M10 50H990" stroke="black"/>
  <defs data-card-plans="">
    <g data-card-width="640" data-height="160" data-width="560" data-rows="1" data-scale="1"><path d="M10 80H550" stroke="black"/></g>
    <g data-card-width="390" data-height="320" data-width="680" data-rows="2" data-scale="0.75" data-oversized-frame="yes"><path d="M10 50H670 M670 250H10" stroke="black"/></g>
  </defs>
</svg>`);

export const wideRender = {
  asset: `/library/assets/${sha256(wideSvg)}.svg`,
  width: 1000,
  height: 100,
  minimumScale: 0.6,
  diagnostics: [],
};
