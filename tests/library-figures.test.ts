import assert from "node:assert/strict";
import test from "node:test";
import { arrowAt } from "./helpers/figure-graph.ts";
import { libraryFixture } from "./helpers/library-fixture.ts";
import { prepareFigureViews } from "../scripts/content/figure-build.ts";
import { prepareCompound } from "../shared/chemical-library/chemistry.ts";
import { moleculeToolkit } from "../scripts/molecule-toolkit.ts";
import { figureViewKey } from "../shared/chemical-library/views.ts";

test("published compound labels and reaction separators", async (t) => {
  const toolkit = await moleculeToolkit();
  const ion = prepareCompound(toolkit, {
    id: "cmp_ion",
    title: "Example ion",
    smiles: "[Na+]",
    sources: [{ source: "handbook", locator: "Example 3" }],
  });
  const compounds = [
    ["cmp_chain", "CCC"],
    ["cmp_components", "CO.OC1CCCCO1"],
    ["cmp_isotope", "[13CH3]O.OC1CCCCO1"],
    ["cmp_radical", "c1ccccc#1.[NH2-]"],
    ["cmp_amine", "CNC1CCCCC1"],
    ["cmp_hashed", "CN[C@@H](F)Cl"],
  ].map(([id, smiles]) =>
    prepareCompound(toolkit, {
      id,
      title: "Example structure",
      smiles,
      sources: [{ source: "example", locator: "Structures" }],
    }),
  );
  const hashed = compounds.find((compound) => compound.id === "cmp_hashed")!;
  hashed.layout = {
    coords: {
      a1: { x: -2, y: 1 },
      a2: { x: -1, y: 1 },
      a3: { x: 0, y: 0 },
      a4: { x: 0, y: -1 },
      a5: { x: 1, y: 0 },
    },
    wedgeBonds: [{ from: "a3", to: "a2", style: "hashed" }],
  };
  const library = await libraryFixture();
  const figure = library.entries.rxn_example;
  if (figure.kind !== "figure") throw new Error("Invalid fixture");
  const arrow = arrowAt(figure);
  figure.graph.states.second = {
    compounds: { structure: { ref: "cmp_example" } },
  };
  arrow.to.push({
    state: "second",
    placement: "structure",
    appearance: {
      id: "second",
      sourceKey: "second/structure",
      compound: "cmp_example",
      yield: "20%",
    },
  });
  arrow.drawing.scene.width = 40;
  arrow.drawing.scene.molecules.push({
    id: "second",
    compound: "cmp_example",
    at: { x: 31, y: 4 },
  });
  arrow.drawing.scene.captions = [{ at: { x: 25.5, y: 4 }, text: "+" }];

  const entries = {
    ...library.entries,
    ...Object.fromEntries(
      [ion, ...compounds].map((entry) => [entry.id, entry]),
    ),
  };
  const refs = [figure, ion, ...compounds].map(({ id }) => ({ ref: id }));
  const { renders, assets } = await prepareFigureViews(entries, refs, ".");
  const svg = (ref: string) => {
    const render = renders[figureViewKey({ ref })];
    assert.deepEqual(render.diagnostics, [], ref);
    const asset = assets.find(
      ({ path }) => render.asset === `/library/${path}`,
    );
    assert.ok(asset, ref);
    return asset.bytes.toString();
  };

  await t.test(
    "a labelled ion draws native glyphs and a single circled charge",
    () => {
      const text = svg(ion.id);
      assert.equal(
        (
          text.match(
            /<path\b(?=[^>]*\bclass="atom-0")(?=[^>]*\bdata-label="compound:a1")[^>]*>/g,
          ) ?? []
        ).length,
        2,
      );
      assert.equal(
        (text.match(/data-charge-owner="compound:a1"/g) ?? []).length,
        1,
      );
    },
  );

  await t.test(
    "disconnected compounds, isotope and wedge retain readable labels",
    () => {
      for (const { id } of compounds) svg(id);
      assert.match(
        svg("cmp_components"),
        /<[^>]+(?=[^>]*data-label="compound:a1")(?=[^>]*data-label-text="Me")[^>]+>/,
      );
      assert.doesNotMatch(svg("cmp_isotope"), /data-label-text="Me"/);
    },
  );

  await t.test("saved product separators are rendered once per layout", () => {
    const layouts = svg(figure.id).split(
      /<g[^>]*\bdata-card-width="\d+"[^>]*>/,
    );
    assert.deepEqual(
      layouts.map((art) => (art.match(/data-text="\+"/g) ?? []).length),
      [1, 1, 1, 1],
    );
  });
});
