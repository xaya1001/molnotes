import {
  computeDefaultCoords,
  type ChemicalMolecule as Mol,
} from "../shared/chemical-toolkit.ts";
import type { PythonToolkit as Toolkit } from "./chemical-toolkit.ts";
import {
  relaxedCoordinates,
  relievedCoordinates,
} from "./figure-coordinate-relief.ts";
import {
  atomMaps,
  atomRings,
  graphOf,
  hasLinearDepiction,
  openMolecule,
  graphSignature,
  abbreviatedDrawing,
  placeRingHydrogens,
  type ChemicalGraph,
} from "../shared/chemical-library/chemistry.ts";
import {
  abbreviatedGroups,
  matchingAbbreviations,
  abbreviationFacesLeft,
  abbreviationLabel,
  abbreviationFragments,
  defaultFigureAbbreviations,
  optionalFigureAbbreviations,
  type AbbreviationName,
  type MoleculeAbbreviation,
} from "../shared/molecule-abbreviations.ts";
import type { Compound } from "../shared/chemical-library/types.ts";
import type { StructureInput } from "./figure-input.ts";
import type { FigureStyle } from "../src/ui/library/scene-geometry.ts";
import {
  pathBox,
  pathContours,
  inkIntersectsBox,
} from "../src/ui/library/path-geometry.ts";
import {
  unionBoxes,
  rectangle,
  mainRowBox,
} from "../src/ui/library/geometry-math.ts";
import type { FigureRect } from "../shared/chemical-library/geometry.ts";
import { boxOverlapsPolygon } from "../src/ui/library/geometry-collision.ts";
import { figureDimension } from "./figure-output.ts";
import { ringHydrogens } from "./figure-scaffolds.ts";

const groupElements = Object.keys(abbreviationFragments);
// Assign distinct element tags to these condensed groups during core alignment.
const elementAlignmentAbbreviations: readonly AbbreviationName[] = [
  ...defaultFigureAbbreviations,
  ...optionalFigureAbbreviations,
];
type CoreComparison = "Elements" | "Isotopes";

export function figureAbbreviations(
  rd: Toolkit,
  mol: Mol,
  spec: StructureInput,
  extra: import("./figure-input.ts").SchemeInput["abbreviate"],
  frameMaps: { electronic: number[]; protected: number[] },
  where: string,
  mechanism: boolean,
): { abbreviations: MoleculeAbbreviation[]; abbreviationAtoms?: number[] } {
  if (spec.abbreviate === false) return { abbreviations: [] };
  const maps = atomMaps(mol);
  const fold: MoleculeAbbreviation[] = [];
  const expand: MoleculeAbbreviation[] = [];
  for (const selection of spec.abbreviations ?? []) {
    if (typeof selection === "string") {
      fold.push(selection);
      continue;
    }
    const atom = selection.atom > 0 ? maps.indexOf(selection.atom) : -1;
    if (atom < 0)
      throw new Error(
        `${where}.abbreviations: unknown atom map ${selection.atom}`,
      );
    ("expand" in selection ? expand : fold).push({
      name: selection.name,
      atom,
    });
  }
  const selected = abbreviatedGroups(rd, mol, fold, `${where}.abbreviations`);
  const expanded = abbreviatedGroups(rd, mol, expand, `${where}.abbreviations`);
  const targets = new Set([
    ...frameMaps.electronic,
    ...(spec.arrows ?? []).flatMap((arrow) =>
      [arrow.from, arrow.to].flatMap((s) =>
        [...s.matchAll(/\d+/g)].map((m) => Number(m[0])),
      ),
    ),
  ]);
  const protectedMaps = new Set([
    ...frameMaps.protected,
    ...(spec.enclose ?? []).flatMap((entry) => [
      ...(entry.atoms ?? []),
      ...(entry.bonds ?? []).flat(),
    ]),
  ]);
  const { atoms } = graphOf(mol);
  const electronic = (index: number) =>
    targets.has(maps[index]) ||
    (mechanism && (atoms[index].chg || atoms[index].nRad));
  if (mechanism)
    for (const group of selected) {
      const index = group.atoms.find(electronic);
      if (index !== undefined)
        throw new Error(
          `${where}.abbreviations: ${group.name} must be expanded at mechanism atom ${maps[index] || index + 1}`,
        );
    }

  const explicitNames = [...new Set(selected.map((group) => group.name))];
  const explicitAtoms = new Set(
    [
      ...selected,
      ...expanded,
      ...matchingAbbreviations(rd, mol, explicitNames),
    ].flatMap((group) => group.atoms),
  );
  const candidates = matchingAbbreviations(
    rd,
    mol,
    [...defaultFigureAbbreviations, ...(extra ?? [])],
    true,
  );
  const retained = candidates.filter(
    (group) =>
      !group.atoms.some((index) => explicitAtoms.has(index)) &&
      !group.atoms
        .slice(1)
        .some((index) => electronic(index) || protectedMaps.has(maps[index])),
  );
  if (fold.length || expand.length)
    return {
      abbreviations: [...selected, ...retained].map(({ name, atoms }) => ({
        name,
        atom: atoms[0],
      })),
    };
  const abbreviations = [...new Set(candidates.map((group) => group.name))];
  const all = abbreviatedGroups(rd, mol, abbreviations);
  return {
    abbreviations,
    ...(retained.length === all.length
      ? {}
      : { abbreviationAtoms: retained.map((group) => group.atoms[0]) }),
  };
}
interface Structure {
  compound: Compound;
  spec: StructureInput;
  variant?: string;
  depiction: { smiles: string; atoms: number[] };
}
function descriptionMolecule(
  rd: Toolkit,
  data: {
    molecules: {
      conformers?: { coords: [number, number][] }[];
      bonds?: { stereo?: string }[];
    }[];
  },
  sanitize = false,
) {
  const coordinates = (data.molecules[0].conformers ?? []).map((c) => c.coords);
  for (const conformer of data.molecules[0].conformers ?? [])
    conformer.coords = [];
  let text = JSON.stringify(data);
  for (const points of coordinates)
    text = text.replace(
      '"coords":[]',
      '"coords":[' +
        points
          .map(([x, y]) => `[${x.toExponential()},${y.toExponential()}]`)
          .join(",") +
        "]",
    );
  const mol = rd.get_mol(
    text,
    JSON.stringify({
      sanitize,
      removeHs: false,
      // Assign CIP ranks for canonical depiction. JSON has no directional bonds,
      // so reassignment would erase an existing double-bond configuration.
      assignStereo: !data.molecules[0].bonds?.some(
        (b) => b.stereo === "cis" || b.stereo === "trans",
      ),
    }),
  );
  if (!mol?.is_valid()) {
    mol?.delete();
    throw new Error("Invalid depiction copy");
  }
  return mol;
}
interface DisplayAtoms {
  original: number[];
  labels: Map<number, AbbreviationName>;
}
const displayAtoms = new WeakMap<Mol, DisplayAtoms>();
function contracted(
  rd: Toolkit,
  full: Mol,
  selections: readonly MoleculeAbbreviation[] = [],
  allowed?: number[],
) {
  const groups = abbreviatedGroups(rd, full, selections).filter(
    (g) => !allowed || allowed.includes(g.atoms[0]),
  );
  const roots = new Map(groups.map((g) => [g.atoms[0], g.name]));
  const { mol: shown, original } = groups.length
    ? rd.condense(full, groups)
    : {
        mol: full.copy()!,
        original: graphOf(full).atoms.map((_, i) => i),
      };

  displayAtoms.set(shown, {
    original,
    labels: new Map(
      original.flatMap((atom, i) =>
        roots.has(atom) ? [[i, roots.get(atom)!] as const] : [],
      ),
    ),
  });
  return shown;
}

function matchingCopy(
  rd: Toolkit,
  mol: Mol,
  comparison: CoreComparison = "Elements",
) {
  const data = JSON.parse(mol.get_json());
  const labels = displayAtoms.get(mol)?.labels;
  if (comparison === "Isotopes") {
    for (const [i, atom] of data.molecules[0].atoms.entries()) {
      const name = labels?.get(i);
      atom.isotope = name ? 200 + groupElements.indexOf(name) : (atom.z ?? 6);
    }
  } else {
    for (const [i, name] of labels ?? [])
      data.molecules[0].atoms[i] = {
        z: 60 + elementAlignmentAbbreviations.indexOf(name),
        impHs: 0,
      };
  }
  return descriptionMolecule(rd, data);
}
function ringBondSet(atomRings: number[][]) {
  return new Set(
    atomRings.flatMap((ring) =>
      ring.map((a, i) =>
        [a, ring[(i + 1) % ring.length]].sort((a, b) => a - b).join(","),
      ),
    ),
  );
}
function ringConnectivity(mol: Mol) {
  const graph = graphOf(mol),
    atomRings = rings(mol),
    ringAtoms = new Set(atomRings.flat()),
    ringBonds = ringBondSet(atomRings),
    heavy = (i: number) => (graph.atoms[i].z ?? 6) !== 1,
    exoDegree = new Array<number>(graph.atoms.length).fill(0),
    neighbors: number[][] = Array.from(
      { length: graph.atoms.length },
      () => [],
    );
  for (const {
    atoms: [a, b],
  } of graph.bonds) {
    neighbors[a].push(b);
    neighbors[b].push(a);
    if (ringBonds.has(a < b ? `${a},${b}` : `${b},${a}`)) continue;
    if (heavy(b)) exoDegree[a]++;
    if (heavy(a)) exoDegree[b]++;
  }
  return { ringAtoms, exoDegree, neighbors };
}
function pinnedPairs(
  mol: Mol,
  reference: Mol,
  pairs: [number, number][],
): [number, number][] {
  const current = ringConnectivity(mol),
    ref = ringConnectivity(reference),
    toRef = new Map(pairs.map(([r, m]) => [m, r])),
    blocked = new Set<number>();
  for (const [r, m] of pairs) {
    if (!current.ringAtoms.has(m) || current.exoDegree[m] === ref.exoDegree[r])
      continue;
    for (const neighbor of current.neighbors[m])
      if (toRef.has(neighbor) && !current.ringAtoms.has(neighbor))
        blocked.add(neighbor);
  }
  if (!blocked.size) return pairs;
  const suspect = new Set<number>(blocked),
    suspectQueue = [...blocked];
  while (suspectQueue.length) {
    const atom = suspectQueue.shift()!;
    for (const neighbor of current.neighbors[atom]) {
      if (
        !toRef.has(neighbor) ||
        current.ringAtoms.has(neighbor) ||
        suspect.has(neighbor)
      )
        continue;
      suspect.add(neighbor);
      suspectQueue.push(neighbor);
    }
  }
  const rescued = new Set<number>(),
    rescueQueue: number[] = [];
  for (const [r, m] of pairs) {
    if (!current.ringAtoms.has(m) || current.exoDegree[m] !== ref.exoDegree[r])
      continue;
    for (const neighbor of current.neighbors[m])
      if (suspect.has(neighbor) && !rescued.has(neighbor)) {
        rescued.add(neighbor);
        rescueQueue.push(neighbor);
      }
  }
  while (rescueQueue.length) {
    const atom = rescueQueue.shift()!;
    for (const neighbor of current.neighbors[atom])
      if (suspect.has(neighbor) && !rescued.has(neighbor)) {
        rescued.add(neighbor);
        rescueQueue.push(neighbor);
      }
  }
  return pairs.filter(([, m]) => !suspect.has(m) || rescued.has(m));
}
function alignCore(
  rd: Toolkit,
  mol: Mol,
  reference: Mol,
  core: ReturnType<typeof commonCore>,
  coordgen: boolean,
) {
  const query = rd.get_qmol(core.smarts)!,
    currentMatch = matched(rd, mol, query, core.comparison),
    referenceMatch = matched(rd, reference, query, core.comparison);
  query.delete();
  const current = withCoordinates(rd, mol, xy(mol));
  try {
    rd.alignAtomMap(
      current,
      reference,
      pinnedPairs(
        mol,
        reference,
        referenceMatch.map((atom, i): [number, number] => [
          atom,
          currentMatch[i],
        ]),
      ),
      coordgen,
    );
    return current;
  } catch (error) {
    current.delete();
    throw error;
  }
}

function expandedCoordinates(
  rd: Toolkit,
  shown: Mol,
  full: Mol,
  coordgen: boolean,
) {
  const { original } = displayAtoms.get(shown)!,
    points = xy(shown);
  if (original.length === full.get_num_atoms()) return points;
  const working = openMolecule(rd, full.get_json(), false);
  try {
    rd.alignAtomMap(
      working,
      shown,
      original.map((atom, i) => [i, atom]),
      coordgen,
    );
    working.normalize_depiction(0);
    const expanded = xy(working);
    original.forEach((atom, i) => {
      expanded[atom] = points[i];
    });
    return expanded;
  } finally {
    working.delete();
  }
}

const xy = (mol: Mol) => graphOf(mol).conformers![0].coords;
function withCoordinates(
  rd: Toolkit,
  mol: Mol,
  coordinates: [number, number][],
) {
  const data = JSON.parse(mol.get_json());
  data.molecules[0].conformers = [{ dim: 2, coords: coordinates }];
  const copy = descriptionMolecule(rd, data);
  const atoms = displayAtoms.get(mol);
  if (atoms) displayAtoms.set(copy, atoms);
  return copy;
}

function crowded(mol: Mol, limit: number) {
  const graph = graphOf(mol),
    coords = xy(mol),
    bonds = new Set(
      graph.bonds.map((b) => [...b.atoms].sort((a, b) => a - b).join(",")),
    );
  for (let i = 0; i < coords.length; i++)
    for (let j = i + 1; j < coords.length; j++)
      if (
        !bonds.has(`${i},${j}`) &&
        Math.hypot(coords[i][0] - coords[j][0], coords[i][1] - coords[j][1]) <
          limit
      )
        return true;
  return false;
}
function common(rd: Toolkit, reference: Mol, mol: Mol, strict: boolean) {
  return commonCore(rd, [reference, mol], strict);
}
function commonCore(
  rd: Toolkit,
  molecules: Mol[],
  strict: boolean,
  timeout = 2,
) {
  const list = new rd.MolList();
  const comparison: CoreComparison = molecules.some((mol) =>
    [...(displayAtoms.get(mol)?.labels.values() ?? [])].some(
      (name) => !elementAlignmentAbbreviations.includes(name),
    ),
  )
    ? "Isotopes"
    : "Elements";
  try {
    for (const mol of molecules) {
      const copy = matchingCopy(rd, mol, comparison);
      list.append(copy);
      copy.delete();
    }
    const result: { numAtoms: number; smarts: string; canceled: boolean } =
      JSON.parse(
        rd.get_mcs_as_json(
          list,
          JSON.stringify({
            Timeout: timeout,
            RingMatchesRingOnly: strict,
            CompleteRingsOnly: strict,
            MatchChiralTag: false,
            AtomCompare: comparison,
            BondCompare: "Any",
          }),
        ),
      );
    return { ...result, comparison };
  } finally {
    list.delete();
  }
}
function retainsStereo(rd: Toolkit, mol: Mol, identity: string) {
  const drawn = openMolecule(rd, mol.get_molblock());
  try {
    return graphSignature(rd, drawn) === identity;
  } finally {
    drawn.delete();
  }
}
function matched(
  rd: Toolkit,
  mol: Mol,
  query: Mol,
  comparison: CoreComparison,
): number[] {
  const copy = matchingCopy(rd, mol, comparison);
  try {
    return JSON.parse(copy.get_substruct_match(query)).atoms ?? [];
  } finally {
    copy.delete();
  }
}
function free(mol: Mol, coordgen: boolean) {
  computeDefaultCoords(mol, coordgen);
  return mol;
}
function rings(mol: Mol): number[][] {
  return atomRings(graphOf(mol));
}
function follow(
  rd: Toolkit,
  mol: Mol,
  reference: Mol,
  coordgen: boolean,
  result = common(rd, reference, mol, false),
) {
  if (result.numAtoms < 4) return false;
  const query = rd.get_qmol(result.smarts)!;
  try {
    const rm = matched(rd, reference, query, result.comparison),
      mm = matched(rd, mol, query, result.comparison),
      toRef = new Map(mm.map((a, i) => [a, rm[i]]));
    const graph = graphOf(mol),
      referenceRings = rings(reference),
      freeAtoms = new Set<number>(),
      referenceRingBonds = ringBondSet(referenceRings);
    for (const ring of rings(mol))
      if (
        !ring.every((a, i) => {
          const b = ring[(i + 1) % ring.length];
          return (
            toRef.has(a) &&
            toRef.has(b) &&
            referenceRingBonds.has(
              [toRef.get(a)!, toRef.get(b)!].sort((a, b) => a - b).join(","),
            )
          );
        })
      )
        for (const a of ring) freeAtoms.add(a);
    const pinned = pinnedPairs(
      mol,
      reference,
      mm
        .filter((a) => !freeAtoms.has(a))
        .map((a): [number, number] => [toRef.get(a)!, a]),
    ).map(([, a]) => a);
    if (pinned.length < 4) return false;
    const indices = new Map(pinned.map((a, i) => [a, i])),
      rxy = xy(reference),
      data = JSON.parse(mol.get_json());
    data.molecules = [
      {
        atoms: pinned.map((a) => ({ z: graph.atoms[a].z ?? 6 })),
        bonds: graph.bonds
          .filter((b) => b.atoms.every((a) => indices.has(a)))
          .map((b) => ({ atoms: b.atoms.map((a) => indices.get(a)!) })),
        conformers: [{ dim: 2, coords: [] }],
      },
    ];
    const coords = pinned.map((a) => rxy[toRef.get(a)!]);
    const text = JSON.stringify(data).replace(
      '"coords":[]',
      '"coords":[' +
        coords
          .map(([x, y]) => `[${x.toExponential()},${y.toExponential()}]`)
          .join(",") +
        "]",
    );
    const template = openMolecule(rd, text, false);
    try {
      // Only elements and connectivity constrain the pinned core, as in the loose MCS.
      const pattern = template
        .get_smarts()
        .replace(/(\[[^\]]*\])|[-=#:]/g, (_s, atom) => atom ?? "~");
      if (
        !mol.generate_aligned_coords(
          template,
          JSON.stringify({
            referenceSmarts: pattern,
            acceptFailure: false,
            useCoordGen: coordgen,
          }),
        )
      )
        return false;
      const points = xy(mol);
      if (
        graph.bonds.some(({ atoms: [a, b] }) => {
          const d = Math.hypot(
            points[a][0] - points[b][0],
            points[a][1] - points[b][1],
          );
          return d <= 0.9 || d >= 2.1;
        })
      )
        return false;
      return !crowded(mol, 0.9);
    } finally {
      template.delete();
    }
  } finally {
    query.delete();
  }
}
function orient(
  rd: Toolkit,
  mol: Mol,
  reference: Mol,
  result = common(rd, reference, mol, false),
  graphs?: { current: Mol; reference: Mol },
) {
  if (result.numAtoms < 3 || result.canceled) return;
  const query = rd.get_qmol(result.smarts)!;
  try {
    const rm = matched(
      rd,
      graphs?.reference ?? reference,
      query,
      result.comparison,
    );
    if (!rm.length) return;
    const points = xy(mol),
      rpoints = xy(reference);
    const visible = (drawing: Mol) =>
      new Map(displayAtoms.get(drawing)!.original.map((atom, i) => [atom, i]));
    const currentIndices = graphs && visible(mol),
      referenceIndices = graphs && visible(reference);
    const matching = matchingCopy(
      rd,
      graphs?.current ?? mol,
      result.comparison,
    );
    const matches: { atoms: number[] }[] = JSON.parse(
      matching.get_substruct_matches(
        query,
        JSON.stringify({ uniquify: false, maxMatches: 60 }),
      ),
    );
    matching.delete();
    let best:
      { count: number; error: number; flip: number; angle: number } | undefined;
    for (const match of matches) {
      const pairs = match.atoms.flatMap((atom, i) => {
        const a = currentIndices ? currentIndices.get(atom) : atom;
        const b = referenceIndices ? referenceIndices.get(rm[i]) : rm[i];
        return a === undefined || b === undefined
          ? []
          : [[points[a], rpoints[b]]];
      });
      if (pairs.length < 3 || (best && pairs.length < best.count)) continue;
      const centers = [0, 1].map((j) =>
        [0, 1].map(
          (k) =>
            pairs.reduce((sum, pair) => sum + pair[j][k], 0) / pairs.length,
        ),
      );
      const centered = pairs.map(([p, q]) => [
        p[0] - centers[0][0],
        p[1] - centers[0][1],
        q[0] - centers[1][0],
        q[1] - centers[1][1],
      ]);
      for (const flip of [1, -1]) {
        // Least-squares rotation on the visible part of the common scaffold.
        const dot = centered.reduce(
          (s, [x, y, u, v]) => s + flip * x * u + y * v,
          0,
        );
        const cross = centered.reduce(
          (s, [x, y, u, v]) => s + flip * x * v - y * u,
          0,
        );
        const angle = Math.atan2(cross, dot),
          cos = Math.cos(angle),
          sin = Math.sin(angle);
        const error = centered.reduce(
          (s, [x, y, u, v]) =>
            s +
            (flip * x * cos - y * sin - u) ** 2 +
            (flip * x * sin + y * cos - v) ** 2,
          0,
        );
        if (!best || pairs.length > best.count || error < best.error - 1e-6)
          best = { count: pairs.length, error, flip, angle };
      }
    }
    if (best) {
      const { flip, angle } = best,
        cos = Math.cos(angle),
        sin = Math.sin(angle);
      return points.map(([x, y]): [number, number] => [
        x * flip * cos - y * sin,
        x * flip * sin + y * cos,
      ]);
    }
  } finally {
    query.delete();
  }
}

/** Reuse the route's core, pinned-atom and rigid-orientation chain. */
function alignDepiction(
  rd: Toolkit,
  mol: Mol,
  reference: Mol,
  coordgen: boolean,
  identity: string,
  fresh: () => Mol,
  groupCore?: ReturnType<typeof commonCore>,
) {
  const core = groupCore ?? common(rd, reference, mol, true);
  let aligned = false;
  if (
    core.numAtoms >= 4 &&
    core.numAtoms >=
      0.6 * Math.min(reference.get_num_atoms(), mol.get_num_atoms())
  ) {
    const candidate = alignCore(rd, mol, reference, core, coordgen);
    if (candidate) {
      if (hasLinearDepiction(graphOf(candidate))) {
        mol.delete();
        mol = candidate;
        aligned = retainsStereo(rd, mol, identity);
      } else candidate.delete();
    }
  }
  if (!aligned) {
    mol.delete();
    mol = fresh();
    aligned =
      follow(rd, mol, reference, coordgen, groupCore) &&
      retainsStereo(rd, mol, identity) &&
      hasLinearDepiction(graphOf(mol));
  }
  if (!aligned) {
    mol.delete();
    mol = fresh();
    const coordinates = orient(rd, mol, reference, groupCore);
    if (coordinates) {
      const rotated = withCoordinates(rd, mol, coordinates);
      mol.delete();
      mol = rotated;
    }
  }
  return mol;
}

/** Ring atoms define a series scaffold without the acyclic substituent search. */
function seriesSkeleton(rd: Toolkit, mol: Mol) {
  const data = JSON.parse(mol.get_json()),
    source = data.molecules[0],
    representation = source.extensions?.find(
      (e: { name: string }) => e.name === "rdkitRepresentation",
    ),
    atomRings: number[][] = representation?.atomRings ?? [],
    atoms = [...new Set(atomRings.flat())].sort((a, b) => a - b);
  if (!atoms.length) return matchingCopy(rd, mol);
  const indices = new Map(atoms.map((a, i) => [a, i])),
    bonds: { b: { atoms: number[]; bo?: number }; i: number }[] = source.bonds
      .map((b: { atoms: number[]; bo?: number }, i: number) => ({ b, i }))
      .filter(({ b }: { b: { atoms: number[] } }) =>
        b.atoms.every((a) => indices.has(a)),
      ),
    bondIndices = new Map(bonds.map(({ i }, j) => [i, j]));
  source.atoms = atoms.map((a) => ({ z: source.atoms[a].z ?? 6 }));
  source.bonds = bonds.map(({ b }) => ({
    atoms: b.atoms.map((a) => indices.get(a)),
    bo: b.bo ?? 1,
  }));
  delete source.conformers;
  source.extensions = [
    {
      name: "rdkitRepresentation",
      formatVersion: 2,
      aromaticAtoms: (representation.aromaticAtoms ?? [])
        .filter((a: number) => indices.has(a))
        .map((a: number) => indices.get(a)),
      aromaticBonds: (representation.aromaticBonds ?? [])
        .filter((b: number) => bondIndices.has(b))
        .map((b: number) => bondIndices.get(b)),
      atomRings: atomRings.map((ring) => ring.map((a) => indices.get(a))),
    },
  ];
  return descriptionMolecule(rd, data);
}

/** Group-specific saved layouts share the MCS of every member, leaving base views intact. */
export function depictSeries(
  rd: Toolkit,
  compounds: { compound: Compound; variant?: string }[],
  variant: string,
) {
  if (compounds.length < 2) return false;
  const mols: Mol[] = [],
    skeletons: Mol[] = [];
  try {
    const fresh = (index: number) => {
      const { compound, variant } = compounds[index],
        layout = variant ? compound.variants![variant] : compound.layout,
        source = openMolecule(rd, compound.smiles);
      try {
        return withCoordinates(
          rd,
          source,
          compound.atomIds.map((id) => [
            1.5 * layout.coords[id].x,
            -1.5 * layout.coords[id].y,
          ]),
        );
      } finally {
        source.delete();
      }
    };
    compounds.forEach((_, i) => mols.push(fresh(i)));
    mols.forEach((mol) => skeletons.push(seriesSkeleton(rd, mol)));
    // Zero disables RDKit's elapsed-time cutoff; incomplete results cannot pick a layout.
    const core = commonCore(rd, skeletons, true, 0);
    if (core.canceled)
      throw new Error("Series common-core calculation did not complete");
    if (core.numAtoms < 3) return false;
    const anchor = mols.reduce(
        (best, mol, i) =>
          mol.get_num_atoms() > mols[best].get_num_atoms() ? i : best,
        0,
      ),
      reference = mols[anchor];
    for (const [i, item] of compounds.entries()) {
      if (i !== anchor)
        mols[i] = alignDepiction(
          rd,
          mols[i],
          reference,
          false,
          graphSignature(rd, mols[i]),
          () => fresh(i),
          core,
        );
      mols[i].normalize_depiction(0);
      const points = savedCoordinates(graphOf(mols[i]), xy(mols[i]), [], [], 1),
        layout = item.variant
          ? item.compound.variants![item.variant]
          : item.compound.layout;
      item.compound.variants ??= {};
      item.compound.variants[variant] = {
        ...structuredClone(layout),
        coords: Object.fromEntries(
          item.compound.atomIds.map((id, j) => [id, points[j]]),
        ),
      };
      delete item.compound.variants[variant].chargeAngles;
    }
    return true;
  } finally {
    mols.forEach((mol) => mol.delete());
    skeletons.forEach((mol) => mol.delete());
  }
}

/** Score and save the same centred, quantized coordinates, including folded atoms. */
function savedCoordinates(
  graph: ChemicalGraph,
  fullPoints: [number, number][],
  original: number[],
  points: [number, number][],
  scale: number,
) {
  const expanded = fullPoints.map(([x, y]) => ({ x, y }));
  original.forEach((a, i) => {
    const [x, y] = points[i];
    expanded[a] = { x, y };
  });
  placeRingHydrogens(graph, expanded);
  const xs = expanded.map((p) => p.x),
    ys = expanded.map((p) => p.y),
    cx = (Math.min(...xs) + Math.max(...xs)) / 2,
    cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  return expanded.map(({ x, y }) => ({
    x: figureDimension(((x - cx) / 1.5) * scale),
    y: figureDimension((-(y - cy) / 1.5) * scale),
  }));
}

function nativeLabelCost(
  rd: Toolkit,
  mol: Mol,
  full: Mol,
  fullPoints: [number, number][],
  points: [number, number][],
  spec: StructureInput,
  style: FigureStyle,
) {
  const { original } = displayAtoms.get(mol)!;
  const graph = graphOf(full);
  const saved = savedCoordinates(
    graph,
    fullPoints,
    original,
    points,
    spec.scale ?? 1,
  );
  const angle = ((spec.rot ?? 0) * Math.PI) / 180,
    fx = spec.flip === true || spec.flip === "h" ? -1 : 1,
    fy = spec.flip === "v" ? -1 : 1,
    placed = saved.map(({ x, y }): [number, number] => [
      1.5 * (x * fx * Math.cos(angle) + y * fy * Math.sin(angle)),
      1.5 * (x * fx * Math.sin(angle) - y * fy * Math.cos(angle)),
    ]),
    copy = withCoordinates(rd, full, placed),
    names = new Map(
      [...displayAtoms.get(mol)!.labels].map(([i, name]) => [
        original[i],
        name,
      ]),
    ),
    groups = abbreviatedGroups(
      rd,
      full,
      [...names].map(([atom, name]) => ({ name, atom })),
    ),
    drawn = abbreviatedDrawing(
      rd,
      copy,
      new Set(groups.flatMap((g) => g.bonds)),
    ),
    atomLabels = Object.fromEntries(
      groups.map(({ atoms: [i], attachment: parent, name }) => {
        const left = abbreviationFacesLeft(
          { x: placed[i][0], y: placed[i][1] },
          { x: placed[parent][0], y: placed[parent][1] },
        );
        return [
          i,
          abbreviationLabel(name, left, (graph.atoms[parent].z ?? 6) === 6),
        ];
      }),
    );
  for (const group of groups)
    for (const a of group.atoms.slice(1)) atomLabels[a] = "";
  try {
    const bond = parseFloat(style.values["--chemical-bond"]),
      svg = drawn.mol.get_svg_with_highlights(
        JSON.stringify({
          width: 800,
          height: 800,
          scalingFactor: bond / 1.5,
          fixedBondLength: bond / 1.5,
          fixedFontSize: parseFloat(style.values["--chemical-font"]),
          bondLineWidth: parseFloat(style.values["--chemical-line"]),
          scaleBondWidth: false,
          atoms: graph.atoms.map((_, i) => i),
          bonds: [],
          highlightRadius: 0.1,
          atomHighlightsAreCircles: true,
          noFreetype: false,
          atomLabels,
          addChiralHs: true,
          additionalAtomLabelPadding: parseFloat(
            style.values["--chemical-atom-label-padding"],
          ),
          multipleBondOffset: parseFloat(
            style.values["--chemical-multiple-bond-offset"],
          ),
        }),
      ),
      boxes = new Map<number, FigureRect>(),
      glyphs = new Map<number, FigureRect[]>(),
      bonds: {
        contours: ReturnType<typeof pathContours>;
        atoms: number[];
        filled: boolean;
        width: number;
      }[] = [];
    const positions = new Map<number, { x: number; y: number }>();
    for (const match of svg.matchAll(/<ellipse\b[^>]*>/g)) {
      const atom = /class=['"]atom-(\d+)/.exec(match[0]);
      if (atom)
        positions.set(Number(atom[1]), {
          x: Number(/cx=['"]([^'"]+)/.exec(match[0])![1]),
          y: Number(/cy=['"]([^'"]+)/.exec(match[0])![1]),
        });
    }
    const rings: number[][] =
      JSON.parse(full.get_json()).molecules[0].extensions?.find(
        (extension: { name: string }) =>
          extension.name === "rdkitRepresentation",
      )?.atomRings ?? [];
    const hidden = new Set(groups.flatMap((group) => group.atoms.slice(1)));
    const visibleRings = rings.filter((ring) =>
      ring.every((atom) => !hidden.has(atom)),
    );
    for (const match of svg.matchAll(/<path\b[^>]*>/g)) {
      const cls = /class=['"]([^'"]*)/.exec(match[0])?.[1] ?? "",
        d = /\sd=['"]([^'"]*)/.exec(match[0])?.[1];
      if (!d) continue;
      const atom = /^atom-(\d+)$/.exec(cls);
      if (atom) {
        const i = Number(atom[1]),
          glyph = pathBox(d)!,
          b = unionBoxes([boxes.get(i) ?? null, glyph])!;
        boxes.set(i, rectangle(b.x, b.y, b.width, b.height));
        glyphs.set(i, [
          ...(glyphs.get(i) ?? []),
          rectangle(glyph.x, glyph.y, glyph.width, glyph.height),
        ]);
      } else if (cls.startsWith("bond-"))
        bonds.push({
          contours: pathContours(d),
          atoms: [...cls.matchAll(/atom-(\d+)/g)].map((m) => Number(m[1])),
          filled: !/fill:none/.test(match[0]),
          width: Number(/stroke-width:([\d.]+)/.exec(match[0])?.[1] ?? 0),
        });
    }
    // Keep the coarse terminal-label clearance (0.4 depiction units) when
    // measuring real ink, including adjacent unabridged atom labels.
    const clearance = (bond / 1.5) * 0.4;
    let score = 0,
      collisions = 0,
      maximumSpacingCost = 0;
    for (const [i, a] of boxes) {
      for (const [j, b] of boxes)
        if (j > i && (names.has(i) || names.has(j))) {
          if (
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 0.8 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 0.8
          )
            collisions++;
          maximumSpacingCost +=
            (Math.min(a.width, b.width) + clearance) *
            (Math.min(a.height, b.height) + clearance);
          score +=
            Math.max(
              0,
              Math.min(a.right, b.right) - Math.max(a.left, b.left) + clearance,
            ) *
            Math.max(
              0,
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) + clearance,
            );
        }
      // Crossing ink and occupying a ring take precedence over label spacing.
      const main = mainRowBox(glyphs.get(i)!);
      for (const b of bonds)
        if (
          inkIntersectsBox(
            b.contours,
            b.atoms.includes(i) ? main : a,
            b.width,
            b.filled,
          )
        )
          collisions++;
      if (
        names.has(i) &&
        visibleRings.some((ring) => {
          if (ring.includes(i)) return false;
          const polygon = ring.map((atom) => positions.get(atom)!);
          return glyphs.get(i)!.some((box) => boxOverlapsPolygon(box, polygon));
        })
      )
        collisions++;
    }
    return collisions * (maximumSpacingCost + 1) + score;
  } finally {
    if (drawn.mol !== copy) drawn.mol.delete();
    copy.delete();
  }
}

function contractedFor(rd: Toolkit, r: Structure, full: Mol) {
  const layout = r.variant
    ? r.compound.variants![r.variant]
    : r.compound.layout;
  return contracted(
    rd,
    full,
    layout.abbreviations?.map((selection) =>
      typeof selection === "string"
        ? selection
        : { ...selection, atom: r.depiction.atoms.indexOf(selection.atom) },
    ),
    layout.abbreviationAtoms?.map((a) =>
      r.depiction.atoms.indexOf(r.compound.atomIds.indexOf(a)),
    ),
  );
}
/** Depict outward from the largest uncrowded anchor, preserving one core orientation. */
export function depictRoute(
  rd: Toolkit,
  compounds: Map<string, Structure | StructureInput>,
  input: {
    arrows: { from: string[]; to: string[] }[];
    anchor?: string;
    ring_h?: boolean;
    coordgen?: boolean;
  },
  variantName: (key: string) => string,
  style: FigureStyle,
  placeFragments?: (key: string) => void,
) {
  const structures = new Map(
    [...compounds].filter(
      (pair): pair is [string, Structure] => "compound" in pair[1],
    ),
  );
  const links = new Map<string, string[]>(),
    add = (a: string, b?: string) => {
      if (!links.has(a)) links.set(a, []);
      if (b !== undefined) links.get(a)!.push(b);
    };
  for (const { from: ins, to: outs } of input.arrows) {
    for (const o of outs) {
      add(ins[0], o);
      add(o, ins[0]);
    }
    for (const co of ins.slice(1)) {
      add(outs[0], co);
      add(co);
    }
  }
  const mols = new Map<string, Mol>(),
    fulls = new Map<string, Mol>(),
    expected = new Map<string, string>(),
    changed = new Set<string>();
  try {
    for (const [key, r] of structures) {
      let initial = openMolecule(rd, r.depiction.smiles);
      fulls.set(key, initial);
      if (
        (r.spec.ring_h ?? input.ring_h ?? true) &&
        !r.spec.drawing &&
        r.spec.arrows?.length &&
        r.depiction.smiles.includes(".")
      ) {
        // chemfig.load_mol adds ring stereocentre H before fragment depiction.
        const withHs = ringHydrogens(rd, initial);
        if (withHs !== initial) {
          try {
            const ready = descriptionMolecule(
              rd,
              JSON.parse(withHs.get_json()),
              true,
            );
            initial.delete();
            initial = ready;
            fulls.set(key, initial);
          } finally {
            withHs.delete();
          }
        }
      }
      const layout = r.variant
        ? r.compound.variants![r.variant]
        : r.compound.layout;
      const shown = contractedFor(rd, r, initial);
      expected.set(key, graphSignature(rd, shown));
      if (r.spec.drawing) {
        const coords = r.depiction.atoms.map(
          (a) => layout.coords[r.compound.atomIds[a]],
        );
        mols.set(
          key,
          withCoordinates(
            rd,
            initial,
            coords.map((p) => [p.x * 1.5, -p.y * 1.5]),
          ),
        );
        shown.delete();
        continue;
      }
      const mol = free(shown, r.spec.coordgen ?? input.coordgen ?? false);
      mols.set(key, mol);
    }
    if (input.anchor !== undefined && !structures.has(String(input.anchor)))
      throw new Error(`Unknown anchor ${input.anchor}`);
    const ranked = [...structures.keys()]
      .filter((k) => links.has(k))
      .sort(
        (a, b) => mols.get(b)!.get_num_atoms() - mols.get(a)!.get_num_atoms(),
      );
    const anchor =
      input.anchor === undefined
        ? (ranked.find((k) => !crowded(mols.get(k)!, 0.8)) ?? ranked[0])
        : String(input.anchor);
    const queue: [string, string | undefined][] = [
        ...(anchor ? [[anchor, undefined] as [string, undefined]] : []),
        ...[...links.keys()].map((k): [string, undefined] => [k, undefined]),
      ],
      done = new Set<string>();
    while (queue.length) {
      const [key, propagated] = queue.shift()!;
      if (done.has(key)) continue;
      const r = structures.get(key);
      let mol = mols.get(key);
      if (r && mol && !r.spec.drawing) {
        const refKey =
          typeof r.spec.align === "string" || typeof r.spec.align === "number"
            ? String(r.spec.align)
            : propagated;
        if (refKey !== undefined && !compounds.has(refKey))
          throw new Error(`Unknown alignment compound ${refKey}`);
        const reference =
          !(r.spec.arrows?.length && mol.get_smiles().includes(".")) &&
          refKey &&
          done.has(refKey)
            ? mols.get(refKey)
            : undefined;
        const coordgen = r.spec.coordgen ?? input.coordgen ?? false;
        if (reference && r.spec.align !== false) {
          mol = alignDepiction(
            rd,
            mol,
            reference,
            coordgen,
            expected.get(key)!,
            () => free(contractedFor(rd, r, fulls.get(key)!), coordgen),
          );
          mols.set(key, mol);
        }
        let final = mols.get(key)!;
        final.normalize_depiction(0);
        const adopt = (coordinates: [number, number][] | undefined) => {
          if (!coordinates) return;
          const candidate = withCoordinates(rd, final, coordinates);
          if (
            !retainsStereo(rd, candidate, expected.get(key)!) ||
            !hasLinearDepiction(graphOf(candidate))
          ) {
            candidate.delete();
            return;
          }
          mols.set(key, candidate);
          final.delete();
          final = candidate;
        };
        if (!(r.spec.arrows?.length && final.get_smiles().includes(".")))
          adopt(relaxedCoordinates(final));
        const fullPoints = expandedCoordinates(
          rd,
          final,
          fulls.get(key)!,
          coordgen,
        );
        adopt(
          relievedCoordinates(
            final,
            new Map(
              [...displayAtoms.get(final)!.labels].map(([i, name]) => [
                i,
                abbreviationLabel(name, false, true),
              ]),
            ),
            (points) =>
              nativeLabelCost(
                rd,
                final,
                fulls.get(key)!,
                fullPoints,
                points,
                r.spec,
                style,
              ),
          ),
        );
        if (
          reference &&
          refKey &&
          r.spec.align !== false &&
          (displayAtoms.get(final)!.labels.size ||
            displayAtoms.get(reference)!.labels.size)
        ) {
          // Condensation can hide one end of the same chain in the two drawings.
          // Match the chemical graphs, then fit only atoms visible in both.
          const graphs = {
            current: fulls.get(key)!,
            reference: fulls.get(refKey)!,
          };
          adopt(
            orient(
              rd,
              final,
              reference,
              common(rd, graphs.reference, graphs.current, false),
              graphs,
            ),
          );
        }
        // Propagated references include the author's final rot/flip, while the saved placement owns that transform.
        const coords = savedCoordinates(
          graphOf(fulls.get(key)!),
          fullPoints,
          displayAtoms.get(final)!.original,
          xy(final),
          r.spec.scale ?? 1,
        );
        const layout = r.variant
          ? r.compound.variants![r.variant]
          : r.compound.layout;
        const variant = variantName(key);
        r.compound.variants ??= {};
        r.compound.variants[variant] = {
          ...structuredClone(layout),
          coords: Object.fromEntries(
            r.depiction.atoms.map((atom, i) => [
              r.compound.atomIds[atom],
              coords[i],
            ]),
          ),
        };
        delete r.compound.variants[variant].chargeAngles;
        // resolveStructure stages group/annotation settings before depiction.
        // Only the completed layout is a saved view of this source structure.
        if (
          r.variant &&
          r.variant !== variant &&
          !r.variant.startsWith("explicit_h_")
        )
          delete r.compound.variants[r.variant];
        r.variant = variant;
        changed.add(r.compound.id);
        if (placeFragments && final.get_smiles().includes(".")) {
          placeFragments(key);
          const placed = r.compound.variants[variant].coords;
          const original = displayAtoms.get(final)!.original;
          const before = xy(final);
          const after = before.map((point): [number, number] => [...point]);
          original.forEach((atom, i) => {
            if (atom >= r.depiction.atoms.length) return;
            const p = placed[r.compound.atomIds[r.depiction.atoms[atom]]];
            const scale = r.spec.scale ?? 1;
            after[i] = [(1.5 * p.x) / scale, (-1.5 * p.y) / scale];
          });
          // Drawing-only ring H atoms follow their stereocentre's placed basis.
          const graph = graphOf(final);
          const neighbours = (i: number) =>
            graph.bonds.flatMap(({ atoms: [a, b] }) =>
              a === i ? [b] : b === i ? [a] : [],
            );
          original.forEach((atom, i) => {
            if (atom < r.depiction.atoms.length) return;
            const parent = neighbours(i)[0];
            const [a, b] = neighbours(parent).filter(
              (j) => original[j] < r.depiction.atoms.length,
            );
            const u = [
              before[a][0] - before[parent][0],
              before[a][1] - before[parent][1],
            ];
            const v = [
              before[b][0] - before[parent][0],
              before[b][1] - before[parent][1],
            ];
            const h = [
              before[i][0] - before[parent][0],
              before[i][1] - before[parent][1],
            ];
            const determinant = u[0] * v[1] - u[1] * v[0];
            const x = (h[0] * v[1] - h[1] * v[0]) / determinant;
            const y = (u[0] * h[1] - u[1] * h[0]) / determinant;
            const coordinate = (axis: 0 | 1) =>
              after[parent][axis] +
              x * (after[a][axis] - after[parent][axis]) +
              y * (after[b][axis] - after[parent][axis]);
            after[i] = [coordinate(0), coordinate(1)];
          });
          const positioned = withCoordinates(rd, final, after);
          mols.set(key, positioned);
          final.delete();
          final = positioned;
        }
        const angle = ((r.spec.rot ?? 0) * Math.PI) / 180,
          flipX = r.spec.flip === true || r.spec.flip === "h" ? -1 : 1,
          flipY = r.spec.flip === "v" ? -1 : 1;
        if (angle || flipX < 0 || flipY < 0) {
          const rotated = withCoordinates(
            rd,
            final,
            xy(final).map(([x, y]): [number, number] => [
              x * flipX * Math.cos(angle) - y * flipY * Math.sin(angle),
              x * flipX * Math.sin(angle) + y * flipY * Math.cos(angle),
            ]),
          );
          mols.set(key, rotated);
          final.delete();
        }
      }
      done.add(key);
      queue.unshift(
        ...(links.get(key) ?? [])
          .filter((n) => !done.has(n))
          .map((n): [string, string | undefined] => [
            n,
            structures.has(key) ? key : propagated,
          ]),
      );
    }
    return changed;
  } finally {
    for (const mol of mols.values()) mol.delete();
    for (const mol of fulls.values()) mol.delete();
  }
}

export { common as figureCommonCore };
