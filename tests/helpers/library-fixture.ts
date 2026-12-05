import { moleculeToolkit } from "../../scripts/molecule-toolkit.ts";
import { prepareCompound } from "../../shared/chemical-library/chemistry.ts";
import type {
  Library,
  LibrarySnapshot,
  Figure,
} from "../../shared/chemical-library/types.ts";

export async function libraryFixture(): Promise<LibrarySnapshot> {
  const toolkit = await moleculeToolkit();
  const sources = [{ source: "handbook", locator: "Example 1" }];
  const compound = prepareCompound(toolkit, {
    id: "cmp_example",
    title: "Example structure",
    smiles: "CC(N)C(=O)O",
    sources,
  });
  const reaction: Figure = {
    kind: "figure",
    id: "rxn_example",
    title: "Example transformation",
    sources,
    views: {},
    graph: {
      states: {
        input: { compounds: { structure: { ref: compound.id } } },
        output: { compounds: { structure: { ref: compound.id } } },
      },
      arrows: {
        transform: {
          kind: "forward",
          role: "reaction",
          from: [
            {
              state: "input",
              placement: "structure",
              appearance: {
                id: "input",
                sourceKey: "input/structure",
                compound: compound.id,
              },
            },
          ],
          to: [
            {
              state: "output",
              placement: "structure",
              appearance: {
                id: "output",
                sourceKey: "output/structure",
                yield: "80%",
                compound: compound.id,
              },
            },
          ],
          drawing: {
            reagents: ["Reagent"],
            conditions: ["Ambient temperature"],
            scene: {
              width: 24,
              height: 9,
              molecules: [
                { id: "input", compound: compound.id, at: { x: 4, y: 4 } },
                { id: "output", compound: compound.id, at: { x: 20, y: 4 } },
              ],
            },
            arrow: { from: { x: 8, y: 4 }, to: { x: 16, y: 4 }, textWidth: 8 },
          },
        },
      },
    },
  };
  const entries: Library = { [compound.id]: compound, [reaction.id]: reaction };
  return {
    entries,
    uses: {
      cmp_example: [{ path: "/library/#rxn_example", title: reaction.title }],
      rxn_example: [],
    },
  };
}
