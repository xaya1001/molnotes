import { figureViewKey } from "../shared/chemical-library/views.ts";
import { panelGraph } from "./helpers/figure-graph.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import { topicFigures } from "../shared/content-preview.ts";
import type { TopicContent } from "../src/ui/topic/content.ts";
import type { Library, Figure } from "../shared/chemical-library/types.ts";
import { moleculeToolkit } from "../scripts/molecule-toolkit.ts";
import { prepareCompound } from "../shared/chemical-library/chemistry.ts";

test("authoring previews collect and prepare the requested figure views without thumbnails", async () => {
  const compound = await prepareCompound(await moleculeToolkit(), {
    id: "cmp_example",
    title: "Example",
    smiles: "CCO",
    sources: [
      {
        source: "unknown",
        locator: "Example",
        note: "Neutral verification fixture",
      },
    ],
  });
  const mechanism: Figure = {
    id: "mec_example",
    kind: "figure",
    title: "Mechanism",
    sources: compound.sources,
    ...panelGraph(
      ["first", "second"].map((id) => ({
        id,
        title: id,
        scene: {
          width: 4,
          height: 4,
          molecules: [
            { id: "input", compound: compound.id, at: { x: 2, y: 2 } },
          ],
        },
      })),
    ),
  };
  const library: Library = {
    [compound.id]: compound,
    [mechanism.id]: mechanism,
  };
  const errors: string[] = [];
  const topic: TopicContent = {
    parts: [],
    sources: [],
    chapters: [
      {
        id: "example",
        title: "Example",
        number: 1,
        short: "Example",
        minutes: 1,
        lead: "Example",
        refs: [],
        blocks: [
          {
            type: "figure-ref",
            ref: mechanism.id,
            numbers: { "first/input": "7", "second/input": "7" },
          },
          { type: "figure-ref", ref: mechanism.id, frame: "second" },
        ],
      },
    ],
  };
  const figures = topicFigures(topic, "example", errors, library);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    figures.map((f) => f.value),
    [
      {
        ref: mechanism.id,
        numbers: { "first/input": "7", "second/input": "7" },
      },
      { ref: mechanism.id, frame: "second" },
    ],
  );
  assert.deepEqual(
    figures.map((f) => f.title),
    [undefined, undefined],
  );
  assert.ok(figures[1].where.includes("[second]"));
  topic.chapters[0].blocks = [
    { type: "figure-ref", ref: mechanism.id, frame: "missing" },
  ];
  const invalidViewErrors: string[] = [];
  assert.deepEqual(
    topicFigures(topic, "example", invalidViewErrors, library),
    [],
  );
  assert.match(invalidViewErrors[0], /unknown graph view/);

  const { prepareFigureViews } =
    await import("../scripts/content/figure-build.ts");
  const unusedCompound = {
    ...compound,
    id: "cmp_unused",
    smiles: "invalid",
    layout: { coords: {} },
  };
  const overview = { ref: mechanism.id };
  const frame = { ref: mechanism.id, frame: "second" };
  const compoundRef = { ref: compound.id };
  const { renders, assets } = await prepareFigureViews(
    { ...library, [unusedCompound.id]: unusedCompound },
    [
      overview,
      frame,
      { ...compoundRef, caption: "First" },
      { ...compoundRef, caption: "Second" },
    ],
    ".",
  );
  const overviewKey = figureViewKey(overview);
  const frameKey = figureViewKey(frame);
  const compoundKey = figureViewKey(compoundRef);
  assert.deepEqual(
    new Set(Object.keys(renders)),
    new Set([overviewKey, frameKey, compoundKey]),
  );
  const plans = renders[overviewKey].cardPlans;
  assert.ok(plans?.length);
  assert.ok(plans.every(({ width, rows }) => width > 0 && rows > 0));
  assert.equal(renders[frameKey].cardPlans, undefined);
  assert.deepEqual(renders[compoundKey].diagnostics, []);
  const renderPaths = new Set(Object.values(renders).map(({ asset }) => asset));
  assert.deepEqual(
    assets.map(({ path }) => `/library/${path}`).sort(),
    [...renderPaths].sort(),
  );
  for (const asset of assets) {
    assert.equal(asset.content_type, "image/svg+xml");
    assert.match(asset.bytes.toString(), /<svg/);
  }
});
