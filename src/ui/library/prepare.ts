import {
  appearances,
  drawnArrows,
  graphPanels,
  graphView,
  panelArrows,
} from "../../../shared/chemical-library/figure-layout.ts";
import { arrowViaPanels, mergeBoundAnnotations } from "./figure-via.ts";
import { fitFigureCanvas } from "./figure-canvas.ts";
import { chemicalFigureStyle } from "../../../shared/chemical-library/style.ts";
import { prepareMarkush } from "./markush-geometry.ts";
import { finishScaffoldGeometry } from "./scaffold-geometry.ts";
import { conformationGeometry } from "./conformation-geometry.ts";
import type {
  FigureGeometry,
  FigureNode,
  FigureRect,
} from "../../../shared/chemical-library/geometry.ts";
import type { ChemicalToolkit as ChemistryToolkit } from "../../../shared/chemical-toolkit.ts";
import type { FigureFontResolver } from "./font-geometry.ts";
import {
  createFigureScene,
  type FigureStyle,
  type FigureGroup,
} from "./scene-geometry.ts";
import {
  electronArrowShapes,
  lonePairDistance,
  chargeMarks,
  type ArrowIntent,
  type ArrowAtom,
} from "./electron-arrows.ts";
import { drawEnclosure } from "./geometry-enclosures.ts";
import { nativeDepictionGeometry } from "./native-geometry.ts";
import {
  counterionGroups,
  ionPairDistance,
} from "../../../shared/chemical-library/ion-layout.ts";
import { transformPoint, rectangle, unionBoxes } from "./geometry-math.ts";
import { boxOverlapsPolygon } from "./geometry-collision.ts";
import { pathContours, inkIntersectsBox } from "./path-geometry.ts";
import { refreshGeometry } from "./geometry-tree.ts";
import { wrapFigureText, figureLabelLines } from "./text-runs.ts";
import { solidArrow } from "./arrow-layout.ts";
import {
  cardConditionFont,
  cardInset,
  chemicalCardLayout,
  phoneArtworkWidth,
  phoneCardWidth,
} from "./card-layout.ts";
import {
  layoutRoute,
  verticalArrowLabelOffset,
  type RouteMolecule,
} from "./route-layout.ts";

import {
  bondTraces,
  inkBox,
  labelBoxes,
  spaceBondEndpoints,
  spaceChiralHydrogens,
  spaceAtomNumber,
} from "./geometry-spacing.ts";
import {
  drawingMolecule,
  compoundView,
  atomNumberDrawing,
  abbreviatedDrawing,
  compoundAbbreviations,
  atomRings,
  graphOf,
  linearCentres,
  placedCoordinates,
  validateSceneChemistry,
} from "../../../shared/chemical-library/chemistry.ts";
import {
  abbreviationFacesLeft,
  abbreviationLabel,
} from "../../../shared/molecule-abbreviations.ts";
import { reagentGroups } from "../../../shared/chemical-library/reagents.ts";
import type {
  Anchor,
  AtomRef,
  Compound,
  CompoundLayout,
  ArrowPlacement,
  FigureGraph,
  FigureReference,
  Focus,
  GraphArrow,
  FocusGroup,
  Library,
  Participant,
  Point,
  Placement,
  Scene,
} from "../../../shared/chemical-library/types.ts";

const key = (a: AtomRef) => `${a.molecule}:${a.atom}`;
const elementSymbols =
  "* H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og".split(
    " ",
  );
const plus = (a: Point, b: Point) => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (p: Point, s: number) => ({ x: p.x * s, y: p.y * s });
const radians = (n: number) => (n * Math.PI) / 180;
const toward = (angle: number, r: number) => ({
  x: Math.cos(radians(angle)) * r,
  y: Math.sin(radians(angle)) * r,
});
function focusKeys(f?: Focus) {
  return {
    atoms: new Set(f?.primary?.atoms?.map(key)),
    bonds: new Set(
      f?.primary?.bonds?.map(([a, b]) => [key(a), key(b)].sort().join("/")),
    ),
    arrows: new Set(f?.primary?.arrows),
    support: new Set(f?.supporting?.flatMap((g) => g.atoms?.map(key) ?? [])),
    supportBonds: new Set(
      f?.supporting?.flatMap(
        (g) =>
          g.bonds?.map(([a, b]) => [key(a), key(b)].sort().join("/")) ?? [],
      ),
    ),
    supportArrows: new Set(f?.supporting?.flatMap((g) => g.arrows ?? [])),
  };
}
function prefixedFocus(
  f: Focus | undefined,
  prefix: string,
): Focus | undefined {
  if (!f || !prefix) return f;
  const atom = (a: AtomRef) => ({ ...a, molecule: prefix + a.molecule });
  const group = (g: NonNullable<Focus["primary"]>) => ({
    ...g,
    atoms: g.atoms?.map(atom),
    bonds: g.bonds?.map(([a, b]): [AtomRef, AtomRef] => [atom(a), atom(b)]),
    arrows: g.arrows?.map((id) => prefix + id),
  });
  return {
    primary: f.primary ? group(f.primary) : undefined,
    supporting: f.supporting?.map(group),
  };
}
interface PrepareOptions {
  toolkit: ChemistryToolkit;
  fonts: FigureFontResolver;
  style: FigureStyle;
  canvas?: "scene";
  scene?: Scene;
  cardWidth?: number;
  cardWidths?: number[];
  cardScale?: number;
  graph?: FigureGraph;
  items?: string[];
  arrow?: string;
  frameFlow?: "right" | "left" | "down";
  framePrefix?: string;
  frameHeading?: string;
}

export function prepareVia(
  library: Library,
  arrow: GraphArrow,
  reference: FigureReference,
  options: PrepareOptions,
  direction: NonNullable<PrepareOptions["frameFlow"]>,
  prefix = "",
  heading?: string,
) {
  if (!arrow.via || !arrow.drawing) return;
  const { middle } = arrowViaPanels(arrow, arrow.drawing.scene);
  if (!middle.length) return;
  return prepareFigure(
    library,
    { ...reference, frame: undefined },
    {
      toolkit: options.toolkit,
      fonts: options.fonts,
      style: options.style,
      graph: arrow.via,
      items: middle.map(({ id }) => id),
      frameFlow: direction,
      framePrefix: prefix,
      frameHeading: heading,
    },
  );
}

export async function prepareFigure(
  library: Library,
  reference: FigureReference,
  options: PrepareOptions,
): Promise<FigureGeometry> {
  options = {
    ...options,
    style: chemicalFigureStyle(options.style, library[reference.ref]?.style),
  };
  const markush = library[reference.ref];
  if (markush?.kind === "markush")
    return fitFigureCanvas(
      await prepareMarkush(markush, options, (compound) =>
        prepareFigure(
          { [compound.id]: compound },
          { ref: compound.id },
          options,
        ),
      ),
      parseFloat(options.style.values["--chemical-bond"]),
    );
  const ctx = createFigureScene(options.style, options.fonts);
  const { element, label, token } = ctx;
  const stroke = (
    node: FigureNode,
    color = "var(--chemical-ink)",
    width = "var(--chemical-line)",
  ) => {
    ctx.setStyle(node, "stroke", color);
    ctx.setStyle(node, "strokeWidth", width);
    ctx.setStyle(node, "fill", "none");
    return node;
  };
  const entry = library[reference.ref];
  const rootGraph = entry?.kind === "figure" ? entry.graph : undefined;
  const selectedView =
    entry?.kind === "figure" && reference.frame
      ? entry.views[reference.frame]
      : undefined;
  const target =
    selectedView?.items.length === 1 && rootGraph
      ? graphView(rootGraph, selectedView.items[0])
      : undefined;
  const graph = options.graph ?? target?.graph ?? rootGraph;
  const graphEdges = graph ? drawnArrows(graph) : [];
  const route = graph?.layout?.route;
  const selectedArrow =
    options.arrow && graphEdges.find(([id]) => id === options.arrow);
  let cardPlan: FigureGeometry["cardPlan"];
  if (!entry) throw new Error(`Unknown figure ${reference.ref}`);
  const figureNumbers: Record<string, string[]> = {};
  const participantNames: Record<string, string> = {};
  const numbering = (participants: Participant[], prefix = "") => {
    for (const p of participants) {
      if (p.name) participantNames[prefix + p.id] = p.name;
      if (p.number !== undefined || p.name)
        figureNumbers[prefix + p.id] = figureLabelLines(p.number, p.name);
    }
  };
  if (!reference.frame && graphEdges.length)
    for (const [id, arrow] of selectedArrow ? [selectedArrow] : graphEdges)
      numbering(
        [...appearances(arrow.from), ...appearances(arrow.to)],
        !selectedArrow ? id + "/" : "",
      );
  const svg = element("g", {
    role: !reference.frame && graphEdges.length ? "group" : "img",
    "aria-label": entry.title,
    "data-figure": entry.id,
  });
  if (entry.kind === "image")
    throw new Error(`Expected a chemical figure: ${entry.id}`);
  const B = token("--chemical-bond");
  const radicalRadius = token("--chemical-line") * 1.125;
  const pairRadius = token("--chemical-line");
  const toolkit = options.toolkit;
  const atomPoints: Record<string, Point> = {};
  const arrowLabels: Record<string, boolean> = {};
  const arrowVisible: Record<string, boolean> = {};
  const radicalChargeOwners = new Set<string>();
  const atomBonds: [string, string][] = [];
  let width = 0,
    height = 0;
  async function molecule(
    c: Compound,
    layout: CompoundLayout,
    id: string,
    at: Point,
    rotate = 0,
    mirror = false,
    changes?: FocusGroup,
    parent: FigureGroup = svg,
    bracket?: boolean | "ts",
    chargeAims: Record<string, Point> = {},
    deferredCharges?: ((priority: boolean) => void)[],
    explicitRadicals = new Set<string>(),
    allowReagents = false,
    protectedAtoms = new Map<string, "atom" | "bond">(),
    caption?: Placement["caption"],
  ) {
    c = compoundView(toolkit, c, layout);
    const coords = placedCoordinates(toolkit, c, layout, rotate, mirror);
    const mol = drawingMolecule(toolkit, c, coords, layout, rotate, mirror);
    let depiction = mol;
    try {
      const graph = graphOf(mol),
        groups = compoundAbbreviations(toolkit, c, layout),
        reagents =
          allowReagents && layout.reagentAbbreviate !== false
            ? reagentGroups(toolkit, c, graph, protectedAtoms)
            : [],
        folded = new Set([
          ...groups.flatMap((g) => g.atoms),
          ...reagents.flatMap((g) => g.atoms),
        ]),
        hiddenBonds = new Set([
          ...groups.flatMap((g) => g.bonds),
          ...reagents.flatMap((g) => g.bonds),
        ]);
      graph.atoms.forEach((atom, i) => {
        if (atom.nRad && atom.chg)
          radicalChargeOwners.add(key({ molecule: id, atom: c.atomIds[i] }));
      });
      const drawn = abbreviatedDrawing(toolkit, mol, hiddenBonds);
      depiction = drawn.mol;
      const atomLabels: Record<number, string> = {};
      for (const reagent of reagents) {
        for (const i of reagent.atoms) atomLabels[i] = "";
        atomLabels[reagent.root] = reagent.label;
      }
      for (const g of groups) {
        for (const i of g.atoms) atomLabels[i] = "";
        const root = coords[g.atoms[0]],
          outside = coords[g.attachment];
        atomLabels[g.atoms[0]] = abbreviationLabel(
          g.name,
          abbreviationFacesLeft(root, outside),
          (graph.atoms[g.attachment].z ?? 6) === 6,
        );
      }
      // Spell small, separate methyl fragments using the existing Me label.
      // Their atom positions and semantic arrow anchors remain unchanged.
      if (graph.atoms.length > 2 && layout.methylLabels === undefined) {
        const neighbours = graph.atoms.map((): number[] => []);
        for (const {
          atoms: [a, b],
        } of graph.bonds) {
          neighbours[a].push(b);
          neighbours[b].push(a);
        }
        for (const [i, atom] of graph.atoms.entries()) {
          if (
            (atom.z ?? 6) !== 6 ||
            atom.impHs !== 3 ||
            atom.chg ||
            atom.isotope ||
            neighbours[i].length !== 1 ||
            folded.has(i)
          )
            continue;
          const j = neighbours[i][0];
          if (
            neighbours[j].length === 1 &&
            !graph.atoms[j].chg &&
            !folded.has(j)
          )
            atomLabels[i] = "Me";
        }
      }
      if (layout.compact) {
        for (const i of graph.atoms.keys()) atomLabels[i] = "";
        atomLabels[c.atomIds.indexOf(layout.compact.atom)] =
          layout.compact.text;
      }
      for (const id of layout.methylLabels ?? [])
        atomLabels[c.atomIds.indexOf(id)] = "Me";
      const namedGlyphAtoms = new Set<number>();
      for (const [i, atom] of graph.atoms.entries()) {
        if (atom.isotope) namedGlyphAtoms.add(i);
        if (!atom.chg || atomLabels[i]) continue;
        const symbol = elementSymbols[atom.z ?? 6];
        if (!symbol) continue;
        const h = atom.impHs
          ? `H${atom.impHs > 1 ? `<sub>${atom.impHs}</sub>` : ""}`
          : "";
        const neighbors = graph.bonds.flatMap((b) =>
          b.atoms.includes(i) ? [b.atoms.find((a) => a !== i)!] : [],
        );
        // Native orientation places hydrogens across from the attached bonds.
        if (atom.impHs && neighbors.length > 1) {
          namedGlyphAtoms.add(i);
          continue;
        }
        if (atom.isotope) {
          atomLabels[i] = `<sup>${atom.isotope}</sup>${symbol}${h}`;
          continue;
        }
        atomLabels[i] =
          (!neighbors.length && [8, 16].includes(atom.z ?? 6)) ||
          (neighbors.length === 1 && coords[neighbors[0]].x > coords[i].x)
            ? h + symbol
            : symbol + h;
      }
      for (const t of c.template ?? [])
        atomLabels[c.atomIds.indexOf(t.atom)] = t.label;
      for (const unit of layout.repeatUnits ?? [])
        if (unit.compact)
          atomLabels[c.atomIds.indexOf(unit.atoms[0])] =
            `(CH<sub>2</sub>)<sub>${unit.label}</sub>`;
      const xs = coords.map((p) => p.x),
        ys = coords.map((p) => p.y);
      const drawSvg = (
        count: number,
        handle = depiction,
        atomNotes = false,
        indices?: number[],
        noFreetype = false,
      ) =>
        handle.get_svg_with_highlights(
          JSON.stringify({
            width: Math.ceil((Math.max(...xs) - Math.min(...xs)) * B + 100),
            height: Math.ceil((Math.max(...ys) - Math.min(...ys)) * B + 100),
            scalingFactor: B / 1.5,
            fixedBondLength: B / 1.5,
            bondLineWidth: token("--chemical-line"),
            scaleBondWidth: false,
            additionalAtomLabelPadding: token("--chemical-atom-label-padding"),
            multipleBondOffset: token("--chemical-multiple-bond-offset"),
            fixedFontSize: token("--chemical-font"),
            noFreetype,
            atomColourPalette: "bw",
            atomLabelDeuteriumTritium: true,
            addStereoAnnotation: atomNotes
              ? false
              : (layout.stereoAnnotations ?? false),
            annotationFontScale: atomNotes
              ? token("--chemical-atom-note-scale")
              : 0.65,
            atomLabels: indices
              ? Object.fromEntries(
                  indices.flatMap((original, i) =>
                    atomLabels[original] === undefined
                      ? []
                      : [[i, atomLabels[original]]],
                  ),
                )
              : atomLabels,
            atoms: Array.from({ length: count }, (_, i) => i),
            bonds: [],
            highlightRadius: 0.1,
            atomHighlightsAreCircles: true,
            prepareMolsBeforeDrawing: true,
            addChiralHs: !layout.scaffold && layout.ringHydrogens !== false,
            useMolBlockWedging: !!layout.wedgeBonds?.length,
            wedgeBonds: !layout.wedgeBonds?.length,
          }),
        );
      const draw = (...args: Parameters<typeof drawSvg>) =>
        nativeDepictionGeometry(drawSvg(...args));
      let doc = draw(graph.atoms.length);
      // Native preparation adds drawing-only H atoms for fused stereocentres.
      // Include their highlight centres so bond-size diagnostics measure them too.
      const count = Math.max(
        graph.atoms.length,
        ...[
          ...ctx.nodes(doc, (node) => node.attributes.class !== undefined),
        ].flatMap((e) =>
          [...(ctx.get(e, "class") ?? "").matchAll(/atom-(\d+)/g)].map(
            (m) => Number(m[1]) + 1,
          ),
        ),
      );
      if (count > graph.atoms.length) doc = draw(count);
      const nativeGlyphs = new Map<number, string[]>();
      if (namedGlyphAtoms.size) {
        const textSvg = drawSvg(count, depiction, false, undefined, true);
        for (const [, index, character] of textSvg.matchAll(
          /<text\b[^>]+class='atom-(\d+)'[^>]*>\s*([^<]+?)\s*<\/text>/g,
        )) {
          const i = Number(index);
          if (!namedGlyphAtoms.has(i)) continue;
          const letters = nativeGlyphs.get(i) ?? [];
          letters.push(character);
          nativeGlyphs.set(i, letters);
        }
      }
      const positions = Array.from({ length: count }, (_, i) => {
        const e = ctx
          .nodes(doc)
          .filter((node) => node.kind === "ellipse")
          .filter((node) =>
            (node.attributes.class ?? "").split(" ").includes(`atom-${i}`),
          )[0];
        if (!e) throw new Error(`${c.id}: missing atom position ${i}`);
        return {
          x: Number(ctx.get(e, "cx")),
          y: Number(ctx.get(e, "cy")),
        };
      });
      const shift = {
        x: at.x * B + coords[0].x * B - positions[0].x,
        y: at.y * B + coords[0].y * B - positions[0].y,
      };
      const g = element("g", {
        transform: `translate(${shift.x} ${shift.y})`,
        "data-molecule": id,
        "data-compound": c.id,
      });
      const counterions =
        layout.ionPairs !== "keep" && c.smiles.includes(".")
          ? counterionGroups(
              graph,
              new Set(
                Object.keys(layout.pins ?? {}).map((atom) =>
                  c.atomIds.indexOf(atom),
                ),
              ),
            )
          : [];
      if (counterions.length) {
        const pairDistances = counterions.map(({ atoms, pivot, centres }) => {
          const distant = positions[pivot];
          const distances = centres.map((i) =>
            Math.hypot(distant.x - positions[i].x, distant.y - positions[i].y),
          );
          const distance = Math.min(...distances);
          return {
            atoms: [pivot, centres[distances.indexOf(distance)]].map((i) =>
              key({ molecule: id, atom: c.atomIds[i] }),
            ),
            distance: distance / B,
            expected: ionPairDistance(atoms.length),
          };
        });
        ctx.setData(g, "ionPairDistances", JSON.stringify(pairDistances));
      }
      const nativeBonds = new Map<number, [number, number]>();
      const bondParts = new Map<number, number>();
      for (const e of ctx
        .nodes(doc)
        .filter((node) => node.kind === "path")
        .filter((node) => (node.attributes.class ?? "").includes("bond-"))) {
        const cls = ctx.get(e, "class")!;
        const i = Number(/bond-(\d+)/.exec(cls)![1]);
        bondParts.set(i, (bondParts.get(i) ?? 0) + 1);
        const atoms = [...cls.matchAll(/atom-(\d+)/g)].map((m) => Number(m[1]));
        if (i >= drawn.bonds.length && atoms.length === 2)
          nativeBonds.set(i, [atoms[0], atoms[1]]);
      }
      const compactRepeats = new Set(
        (layout.repeatUnits ?? [])
          .filter((u) => u.compact)
          .flatMap((u) => u.atoms),
      );
      if (compactRepeats.size)
        ctx.setData(
          g,
          "regularBondLengths",
          JSON.stringify(
            graph.bonds
              .filter(({ atoms }) =>
                atoms.every((i) => !compactRepeats.has(c.atomIds[i])),
              )
              .map(({ atoms: [a, b] }) =>
                Math.hypot(
                  positions[a].x - positions[b].x,
                  positions[a].y - positions[b].y,
                ),
              ),
          ),
        );
      if (layout.scaffold) {
        const core = new Set(
          layout.scaffold.bonds.flat().map((id) => c.atomIds.indexOf(id)),
        );
        const adjacent = graph.atoms.map(() => [] as number[]);
        for (const {
          atoms: [a, b],
        } of graph.bonds) {
          adjacent[a].push(b);
          adjacent[b].push(a);
        }
        const left = new Set(
          graph.atoms.map((_, i) => i).filter((i) => !core.has(i)),
        );
        const regular = new Set<number>();
        while (left.size) {
          const first = left.values().next().value!,
            todo = [first],
            component = [first];
          left.delete(first);
          let attachments = 0;
          while (todo.length)
            for (const n of adjacent[todo.pop()!]) {
              if (core.has(n)) attachments++;
              else if (left.delete(n)) {
                component.push(n);
                todo.push(n);
              }
            }
          if (attachments === 1) component.forEach((i) => regular.add(i));
        }
        // A bridge anchored at both ends retains its constrained projection.
        ctx.setData(
          g,
          "regularBondLengths",
          JSON.stringify(
            graph.bonds
              .filter(({ atoms }) => atoms.some((i) => regular.has(i)))
              .map(({ atoms: [a, b] }) =>
                Math.hypot(
                  positions[a].x - positions[b].x,
                  positions[a].y - positions[b].y,
                ),
              ),
          ),
        );
      }
      ctx.append(parent, g);
      const f = focusKeys({ primary: changes });
      // Changes are stored on the full graph. A folded group displays its
      // changed interior at the visible abbreviation root.
      for (const group of groups) {
        const ids = group.atoms.map((i) =>
          key({ molecule: id, atom: c.atomIds[i] }),
        );
        if (
          ids.some((a) => f.atoms.has(a)) ||
          group.bonds.some((b) =>
            f.bonds.has(
              graph.bonds[b].atoms
                .map((i) => key({ molecule: id, atom: c.atomIds[i] }))
                .sort()
                .join("/"),
            ),
          )
        )
          f.atoms.add(ids[0]);
      }
      const glyphCounts = new Map<number, number>();
      const strippedChargeAtoms = new Set<string>();
      for (const node of [...doc.children]) {
        if (node.kind === "rect" || node.kind === "ellipse") continue;
        const cls = ctx.get(node, "class") ?? "";
        const bi = /bond-(\d+)/.exec(cls),
          ai = [...cls.matchAll(/atom-(\d+)/g)].map((m) => Number(m[1]));
        if (
          bi &&
          (layout.compact || hiddenBonds.has(drawn.bonds[Number(bi[1])]))
        )
          continue;
        if (
          !bi &&
          layout.compact &&
          ai.some((i) => c.atomIds[i] !== layout.compact!.atom)
        )
          continue;
        if (
          !bi &&
          ai.some(
            (i) =>
              folded.has(i) &&
              !groups.some((g) => g.atoms[0] === i) &&
              !reagents.some((g) => g.root === i),
          )
        )
          continue;
        const e = node;
        if (
          e.kind === "path" &&
          [e.paint.fill, e.paint.stroke].some(
            (color) => !/^(none|#([0-9a-f]{2})\2\2)$/i.test(color),
          )
        )
          ctx.setData(e, "unexpectedNativeMark", id);
        if (
          e.kind === "path" &&
          !bi &&
          ai.length === 1 &&
          graph.atoms[ai[0]]?.nRad &&
          e.bounds &&
          Math.max(e.bounds.width, e.bounds.height) < B * 0.1
        ) {
          const owner = key({ molecule: id, atom: c.atomIds[ai[0]] });
          if (!graph.atoms[ai[0]].chg && !explicitRadicals.has(owner)) {
            const box = e.bounds;
            const x = box.x + box.width / 2,
              y = box.y + box.height / 2;
            const dx = x - positions[ai[0]].x,
              dy = y - positions[ai[0]].y;
            const shift =
              (radicalRadius + token("--chemical-line") - box.width / 2) /
              (Math.hypot(dx, dy) || 1);
            ctx.append(
              g,
              element("circle", {
                cx: x + dx * shift,
                cy: y + dy * shift,
                r: radicalRadius,
                "data-radical-owner": owner,
                "data-label": owner + ":radical",
                fill: f.atoms.has(owner)
                  ? "var(--chemical-focus)"
                  : f.support.has(owner)
                    ? "var(--chemical-support)"
                    : "var(--chemical-ink)",
              }),
            );
          }
          continue;
        }
        if (e.kind === "path" && !bi && !ai.length) continue;
        if (!bi && nativeGlyphs.has(ai[0])) {
          const i = ai[0],
            index = glyphCounts.get(i) ?? 0;
          glyphCounts.set(i, index + 1);
          const letters = nativeGlyphs.get(i)!;
          const glyph = letters[index];
          if (/^[+−-]$/.test(glyph)) {
            strippedChargeAtoms.add(key({ molecule: id, atom: c.atomIds[i] }));
            continue;
          }
          const symbol = elementSymbols[graph.atoms[i].z ?? 6];
          const start = letters.indexOf(symbol[0]);
          if (start >= 0 && index >= start && index < start + symbol.length)
            ctx.set(e, "data-element-anchor", "true");
          if (graph.atoms[i].isotope && index < start && /^\d+$/.test(glyph))
            ctx.set(e, "data-isotope-mass", "true");
        }
        if (e.kind === "path" && bi) {
          const drawnIndex = Number(bi[1]);
          const index =
            drawn.bonds[drawnIndex] ??
            graph.bonds.length + drawnIndex - drawn.bonds.length;
          const ids = ai.map((i) =>
            key({
              molecule: id,
              atom: c.atomIds[i] ?? `hydrogen-${i - c.atomIds.length}`,
            }),
          );
          const stereoMark =
            (e.paint.fill !== "none" || (bondParts.get(drawnIndex) ?? 0) > 2) &&
            ai.some(
              (i) =>
                graph.atoms[i]?.stereo &&
                f.atoms.has(key({ molecule: id, atom: c.atomIds[i] })),
            );
          const primary = f.bonds.has([...ids].sort().join("/")) || stereoMark;
          const supporting = f.supportBonds.has([...ids].sort().join("/"));
          ctx.setStyle(
            e,
            "stroke",
            primary
              ? "var(--chemical-focus)"
              : supporting
                ? "var(--chemical-support)"
                : "var(--chemical-ink)",
          );
          ctx.setStyle(e, "strokeWidth", "var(--chemical-line)");
          if (e.paint.fill && e.paint.fill !== "none") {
            // RDKit solid wedges are filled triangles. An added miter stroke
            // extends their narrow tip beyond the stereocenter.
            ctx.setStyle(e, "fill", e.paint.stroke);
            ctx.setStyle(e, "stroke", "none");
            ctx.setStyle(e, "strokeWidth", "0");
          }
          ctx.set(e, "data-bond", `${id}:b${index}`);
          ctx.set(e, "data-atoms", ids.join(" "));
        } else if (e.kind === "text" || (e.kind === "path" && ai.length)) {
          const aid = ai.length
            ? key({
                molecule: id,
                atom:
                  c.atomIds[ai[0]] ?? `hydrogen-${ai[0] - c.atomIds.length}`,
              })
            : "";
          ctx.set(e, "data-label", aid || `${id}:annotation`);
          if (atomLabels[ai[0]])
            ctx.set(e, "data-label-text", atomLabels[ai[0]]);
          if (groups.some((group) => group.atoms[0] === ai[0]))
            ctx.set(e, "data-abbreviation", aid);
          if (
            graph.atoms[ai[0]]?.chg &&
            /^[+−-]$/.test(e.kind === "text" ? e.text : "")
          ) {
            ctx.set(e, "data-label", `${aid}:charge`);
            ctx.set(e, "data-charge-owner", aid);
          }
          ctx.setStyle(
            e,
            "fill",
            f.atoms.has(aid)
              ? "var(--chemical-focus)"
              : f.support.has(aid)
                ? "var(--chemical-support)"
                : "var(--chemical-ink)",
          );
        }
        ctx.append(g, e);
      }
      const glyphsByAtom = new Map<string, FigureNode[]>();
      for (const node of ctx.nodes(g)) {
        const owner = ctx.data(node, "label");
        if (owner)
          glyphsByAtom.set(owner, [...(glyphsByAtom.get(owner) ?? []), node]);
      }
      for (const [i, atom] of graph.atoms.entries()) {
        const symbol = elementSymbols[atom.z ?? 6];
        if (
          symbol.length !== 2 ||
          (atomLabels[i] && !atom.isotope && !atomLabels[i].startsWith(symbol))
        )
          continue;
        const aid = key({ molecule: id, atom: c.atomIds[i] });
        const label = glyphsByAtom.get(aid) ?? [];
        const glyphs = atom.isotope
          ? label.filter(
              (node) => node.attributes["data-element-anchor"] === "true",
            )
          : label.slice(0, 2);
        if (glyphs.length !== 2) continue;
        const [first, second] = glyphs.map((node) => inkBox(node, g, ctx));
        const x =
          (Math.min(first.left, second.left) +
            Math.max(first.right, second.right)) /
          2;
        const y = (first.top + first.bottom) / 2;
        const dx = positions[i].x - x,
          dy = positions[i].y - y;
        for (const glyph of glyphs) {
          ctx.set(glyph, "transform", `translate(${dx} ${dy})`);
          ctx.set(glyph, "data-element-anchor", "true");
        }
      }
      for (const reagent of reagents) {
        const aid = key({ molecule: id, atom: c.atomIds[reagent.root] });
        const glyphs = glyphsByAtom.get(aid) ?? [];
        const plain = reagent.label.replace(/<[^>]+>/g, "");
        const symbol = elementSymbols[graph.atoms[reagent.root].z ?? 6];
        const index = plain.lastIndexOf(symbol);
        const glyph = glyphs[index];
        if (!glyph) continue;
        ctx.set(glyph, "data-element-anchor", "true");
        const box = inkBox(glyph, g, ctx);
        const dx = positions[reagent.root].x - (box.left + box.right) / 2;
        const dy = positions[reagent.root].y - (box.top + box.bottom) / 2;
        for (const node of glyphs)
          ctx.set(node, "transform", `translate(${dx} ${dy})`);
        for (const i of reagent.glyphAtoms.slice(1)) {
          const symbol = elementSymbols[graph.atoms[i].z ?? 6];
          const node = glyphs[plain.indexOf(symbol)];
          const box = inkBox(node, g, ctx);
          positions[i] = {
            x: (box.left + box.right) / 2,
            y: (box.top + box.bottom) / 2,
          };
          const owner = key({ molecule: id, atom: c.atomIds[i] });
          ctx.set(node, "data-label", owner);
          ctx.set(node, "data-element-anchor", "true");
          glyphsByAtom.set(owner, [node]);
          glyphsByAtom.set(
            aid,
            glyphsByAtom.get(aid)!.filter((glyph) => glyph !== node),
          );
        }
      }
      for (const [i] of graph.atoms.entries()) {
        const aid = key({ molecule: id, atom: c.atomIds[i] });
        const glyphs = glyphsByAtom.get(aid) ?? [];
        if (
          !glyphs.length ||
          glyphs.some(
            (node) => node.attributes["data-element-anchor"] === "true",
          )
        )
          continue;
        glyphs.sort((a, b) => {
          const distance = (node: FigureNode) => {
            const box = inkBox(node, g, ctx);
            return Math.hypot(
              (box.left + box.right) / 2 - positions[i].x,
              (box.top + box.bottom) / 2 - positions[i].y,
            );
          };
          return distance(a) - distance(b);
        });
        ctx.set(glyphs[0], "data-element-anchor", "true");
      }
      for (const [i, atom] of graph.atoms.entries()) {
        if (!atom.isotope) continue;
        const glyphs =
          glyphsByAtom.get(key({ molecule: id, atom: c.atomIds[i] })) ?? [];
        const main = glyphs.find(
          (g) => g.attributes["data-element-anchor"] === "true",
        );
        if (!main) continue;
        const row = inkBox(main, g, ctx);
        const prefix = glyphs.filter(
          (glyph) => glyph.attributes["data-isotope-mass"] === "true",
        );
        if (!prefix.length) continue;
        const mass = unionBoxes(prefix.map((glyph) => inkBox(glyph, g, ctx)))!;
        const dx = row.left + row.width * 0.26 - (mass.x + mass.width);
        const dy =
          row.top - token("--chemical-line") * 0.5 - (mass.y + mass.height);
        for (const glyph of prefix)
          ctx.set(glyph, "transform", `translate(${dx} ${dy})`);
      }
      const localPoints: Record<string, Point> = {};
      positions.forEach((p, i) => {
        const atom = key({
          molecule: id,
          atom: c.atomIds[i] ?? `hydrogen-${i - c.atomIds.length}`,
        });
        localPoints[atom] = p;
      });
      spaceBondEndpoints(
        g,
        ctx,
        localPoints,
        strippedChargeAtoms,
        token("--chemical-atom-label-padding") * B,
        new Set(
          graph.atoms.flatMap((atom, i) =>
            atom.isotope ? [key({ molecule: id, atom: c.atomIds[i] })] : [],
          ),
        ),
      );
      const rings = atomRings(graph);
      spaceChiralHydrogens(
        g,
        positions,
        graph.atoms.length,
        nativeBonds,
        graph.bonds,
        ctx,
        rings,
      );
      ctx.setData(
        g,
        "bondLengths",
        JSON.stringify(
          [
            ...graph.bonds
              .filter((_, i) => !hiddenBonds.has(i))
              .map(({ atoms }) => atoms),
            ...nativeBonds.values(),
          ].map(([a, b]) =>
            Math.hypot(
              positions[a].x - positions[b].x,
              positions[a].y - positions[b].y,
            ),
          ),
        ),
      );
      finishScaffoldGeometry(g, layout, c.atomIds, positions, ctx, mirror);
      positions.forEach((p, i) => {
        const atom = key({
          molecule: id,
          atom: c.atomIds[i] ?? `hydrogen-${i - c.atomIds.length}`,
        });
        localPoints[atom] = p;
        atomPoints[atom] = plus(p, shift);
        arrowVisible[atom] =
          !folded.has(i) ||
          groups.some((group) => group.atoms[0] === i) ||
          reagents.some((group) => group.glyphAtoms.includes(i));
        arrowLabels[atom] =
          !graph.atoms[i] ||
          (graph.atoms[i].z ?? 6) !== 6 ||
          !!graph.atoms[i].chg ||
          !!atomLabels[i];
      });
      ctx.setData(g, "atomPoints", JSON.stringify(localPoints));
      const linear = linearCentres(graph)
        .filter((centre) => centre.every((i) => !folded.has(i)))
        .map((centre) =>
          centre.map((i) => key({ molecule: id, atom: c.atomIds[i] })),
        );
      ctx.setData(g, "linearCentres", JSON.stringify(linear));
      for (const {
        atoms: [a, b],
      } of [
        ...graph.bonds.filter((_, i) => !hiddenBonds.has(i)),
        ...[...nativeBonds.values()].map((atoms) => ({ atoms })),
      ])
        atomBonds.push([
          key({
            molecule: id,
            atom: c.atomIds[a] ?? `hydrogen-${a - c.atomIds.length}`,
          }),
          key({
            molecule: id,
            atom: c.atomIds[b] ?? `hydrogen-${b - c.atomIds.length}`,
          }),
        ]);
      ctx.setData(
        g,
        "atomRings",
        JSON.stringify(
          rings
            .filter((ring) => ring.every((atom) => !folded.has(atom)))
            .map((ring) =>
              ring.map((atom) => key({ molecule: id, atom: c.atomIds[atom] })),
            ),
        ),
      );
      if (layout.compact) {
        const compact = layout.compact;
        const idx = c.atomIds.indexOf(layout.compact.atom);
        const glyphs = [
          ...ctx.nodes(
            g,
            (node) =>
              ctx.data(node, "label") ===
              key({ molecule: id, atom: compact.atom }),
          ),
        ];
        const glyph =
          layout.compact.anchor === "last" ? glyphs.at(-1)! : glyphs[0];
        const box = ctx.box(glyph),
          p = positions[idx];
        const dx = p.x - box.x - box.width / 2,
          dy = p.y - box.y - box.height / 2;
        for (const e of glyphs)
          ctx.set(e, "transform", `translate(${dx} ${dy})`);
      }
      const drawCharges = (priority: boolean) => {
        const chargeValues: Record<string, number> = {},
          chargeBoxes: Record<string, import("./electron-arrows.ts").ArrowBox> =
            {};
        for (const [i, atom] of graph.atoms.entries()) {
          if (
            !!chargeAims[key({ molecule: id, atom: c.atomIds[i] })] !== priority
          )
            continue;
          const group =
            groups.find((group) => group.atoms[0] === i) ??
            reagents.find((group) => group.root === i);
          const value = group
            ? group.atoms.reduce((sum, a) => sum + (graph.atoms[a].chg ?? 0), 0)
            : atom.chg;
          if (!value || (folded.has(i) && !group)) continue;
          chargeValues[String(i)] = value;
        }
        if (!Object.keys(chargeValues).length) return;
        for (const i of graph.atoms.keys()) {
          const aid = key({ molecule: id, atom: c.atomIds[i] });
          const labelNodes = glyphsByAtom.get(aid) ?? [];
          const anchorNodes = labelNodes.filter(
            (node) => node.attributes["data-element-anchor"] === "true",
          );
          const useAnchor =
            anchorNodes.length &&
            !graph.atoms[i].isotope &&
            !counterions.some(
              ({ atoms, pivot }) => atoms.length > 1 && pivot === i,
            );
          const boxes = (useAnchor ? anchorNodes : labelNodes).map((node) =>
            inkBox(node, g, ctx),
          );
          if (useAnchor) {
            const allBoxes = labelNodes.map((node) => inkBox(node, g, ctx));
            for (const [index, node] of labelNodes.entries())
              if (!anchorNodes.includes(node))
                chargeBoxes[`glyph:${i}:${index}`] = allBoxes[index];
            if (labelNodes.length > anchorNodes.length)
              chargeBoxes[`union:${i}`] = {
                left: Math.min(...allBoxes.map((b) => b.left)),
                right: Math.max(...allBoxes.map((b) => b.right)),
                top: Math.min(...allBoxes.map((b) => b.top)),
                bottom: Math.max(...allBoxes.map((b) => b.bottom)),
              };
          }
          if (boxes.length)
            chargeBoxes[String(i)] = {
              left: Math.min(...boxes.map((b) => b.left)),
              right: Math.max(...boxes.map((b) => b.right)),
              top: Math.min(...boxes.map((b) => b.top)),
              bottom: Math.max(...boxes.map((b) => b.bottom)),
            };
        }
        for (const [index, node] of ctx
          .nodes(
            parent,
            (n) =>
              n.kind === "group" &&
              (ctx.data(n, "owner") ?? ctx.data(n, "chargeOwner")) !==
                undefined,
          )
          .entries()) {
          const owner =
            ctx.data(node, "owner") ?? ctx.data(node, "chargeOwner");
          if (!owner.startsWith(id + ":")) continue;
          const box = inkBox(node, g, ctx);
          chargeBoxes[`label:${owner}:${index}`] = box;
        }
        const visible = (i: number) =>
          !folded.has(i) ||
          groups.some((group) => group.atoms[0] === i) ||
          reagents.some((group) => group.glyphAtoms.includes(i));
        const visibleBonds = graph.bonds.filter(
          (b, i) => !hiddenBonds.has(i) && b.atoms.every(visible),
        );
        const lengths = visibleBonds
          .map((b) =>
            Math.hypot(
              positions[b.atoms[0]].x - positions[b.atoms[1]].x,
              positions[b.atoms[0]].y - positions[b.atoms[1]].y,
            ),
          )
          .sort((a, b) => a - b);
        const chargeBond = lengths.length
          ? lengths[Math.floor(lengths.length / 2)]
          : B;
        const marks = chargeMarks(
          Object.fromEntries(
            positions.flatMap((p, i) => (visible(i) ? [[String(i), p]] : [])),
          ),
          visibleBonds.map((b) => b.atoms.map(String) as [string, string]),
          chargeBoxes,
          chargeValues,
          Object.fromEntries(
            c.atomIds.flatMap((atom, i) => {
              const aim = chargeAims[key({ molecule: id, atom })];
              return aim
                ? [[String(i), { x: aim.x - shift.x, y: aim.y - shift.y }]]
                : [];
            }),
          ),
          chargeBond,
          (token("--chemical-font") * chargeBond) / B,
          Object.fromEntries(
            Object.entries(layout.chargeAngles ?? {}).map(([atom, angle]) => [
              String(c.atomIds.indexOf(atom)),
              angle,
            ]),
          ),
          bondTraces(g, ctx).map((trace) => ({
            points: trace.points,
            width: trace.width,
            filled: trace.filled,
          })),
          new Map(
            Object.keys(chargeValues).flatMap((i) =>
              graph.atoms[Number(i)].nRad ? [[i, radicalRadius] as const] : [],
            ),
          ),
        );
        for (const [index, mark] of Object.entries(marks)) {
          const i = Number(index),
            aid = key({ molecule: id, atom: c.atomIds[i] });
          const center = mark.point,
            r = mark.radius;
          const charge = element("g", {
            "data-label": aid + ":charge",
            "data-charge-owner": aid,
            "data-charge-radius": r,
            "data-charge-center": JSON.stringify(center),
          });
          const color = f.atoms.has(aid)
            ? "var(--chemical-focus)"
            : "var(--chemical-ink)";
          const line = token("--chemical-line") * (chargeAims[aid] ? 0.85 : 1);
          ctx.append(
            charge,
            stroke(
              element("circle", { cx: center.x, cy: center.y, r }),
              color,
              String(line),
            ),
          );
          const arm = r * (chargeAims[aid] ? 0.52 : 0.5);
          ctx.append(
            charge,
            stroke(
              element("path", {
                d: `M${center.x - arm} ${center.y}H${center.x + arm}${chargeValues[index] > 0 ? `M${center.x} ${center.y - arm}V${center.y + arm}` : ""}`,
              }),
              color,
              String(chargeAims[aid] ? line * 1.15 : line),
            ),
          );
          if (mark.dot)
            ctx.append(
              charge,
              element("circle", {
                cx: mark.dot.x,
                cy: mark.dot.y,
                r: radicalRadius,
                fill: color,
                "data-radical-owner": aid,
              }),
            );
          ctx.append(g, charge);
        }
      };
      if (deferredCharges) deferredCharges.push(drawCharges);
      else drawCharges(false);
      for (const [atom, number] of Object.entries(layout.atomNumbers ?? {})) {
        const index = c.atomIds.indexOf(atom);
        if (groups.some((group) => group.atoms.slice(1).includes(index)))
          continue;
        const { mol: annotated, indices } = atomNumberDrawing(
          toolkit,
          depiction,
          index,
          number,
        );
        try {
          const notes = draw(
            annotated.get_num_atoms(),
            annotated,
            true,
            indices,
          );
          const origin = ctx.nodes(
            notes,
            (node) =>
              node.kind === "ellipse" &&
              (node.attributes.class ?? "").split(" ").includes("atom-0"),
          )[0];
          const mark = element("g", {
            transform: `translate(${positions[indices[0]].x - Number(ctx.get(origin, "cx"))} ${positions[indices[0]].y - Number(ctx.get(origin, "cy"))})`,
            "data-label": `${id}:atom-number:${atom}`,
            "data-atom-number": number,
          });
          for (const path of ctx.nodes(
            notes,
            (node) =>
              node.kind === "path" &&
              (node.attributes.class ?? "").split(" ").includes("note"),
          ))
            ctx.append(mark, path);
          ctx.append(g, mark);
          spaceAtomNumber(mark, g, positions[index], ctx);
        } finally {
          annotated.delete();
        }
      }
      for (const [index, unit] of (layout.repeatUnits ?? []).entries()) {
        if (unit.compact) continue;
        const inside = new Set(
          unit.atoms.map((atom) => c.atomIds.indexOf(atom)),
        );
        const center = [...inside].reduce(
          (sum, i) => ({
            x: sum.x + positions[i].x / inside.size,
            y: sum.y + positions[i].y / inside.size,
          }),
          { x: 0, y: 0 },
        );
        let last: Point | undefined;
        for (const {
          atoms: [a, b],
        } of graph.bonds) {
          if (inside.has(a) === inside.has(b)) continue;
          const p = positions[a],
            q = positions[b],
            mx = (p.x + q.x) / 2,
            my = (p.y + q.y) / 2,
            dx = q.x - p.x,
            dy = q.y - p.y,
            length = Math.hypot(dx, dy),
            ox = (-dy / length) * B * 0.42,
            oy = (dx / length) * B * 0.42,
            sign = (center.x - mx) * dx + (center.y - my) * dy > 0 ? 1 : -1,
            tx = ((sign * dx) / length) * B * 0.16,
            ty = ((sign * dy) / length) * B * 0.16;
          ctx.append(
            g,
            stroke(
              element("path", {
                d: `M${mx - ox + tx} ${my - oy + ty}L${mx - ox} ${my - oy}L${mx + ox} ${my + oy}L${mx + ox + tx} ${my + oy + ty}`,
                "data-repeat-bracket": `${id}:${index}`,
              }),
            ),
          );
          const low =
            oy > 0 ? { x: mx + ox, y: my + oy } : { x: mx - ox, y: my - oy };
          if (!last || low.x > last.x) last = { x: low.x - tx * 2.2, y: low.y };
        }
        if (last) {
          const mark = label(
            { x: last.x, y: last.y + token("--chemical-font") * 0.85 * 0.75 },
            unit.label,
            `${token("--chemical-font") * 0.85}px`,
          );
          ctx.setData(mark, "label", `${id}:repeat:${index}`);
          ctx.append(g, mark);
        }
      }
      if (bracket) {
        const bounds = ctx.box(g),
          pad = B * 0.3,
          arm = B * 0.4,
          left = bounds.x - pad * 2,
          right = bounds.x + bounds.width + pad * 2,
          top = bounds.y - pad,
          bottom = bounds.y + bounds.height + pad;
        ctx.append(
          g,
          stroke(
            element("path", {
              d: `M${left + arm} ${top}H${left}V${bottom}H${left + arm} M${right - arm} ${top}H${right}V${bottom}H${right - arm}`,
              "data-bracket": id,
            }),
            "var(--chemical-ink)",
            "var(--chemical-reaction-line)",
          ),
        );
        if (bracket === "ts") {
          const mark = label(
            { x: right + B * 0.3, y: top - B * 0.15 },
            "‡",
            "var(--chemical-script-font)",
          );
          ctx.setData(mark, "label", `${id}:transition-state`);
          ctx.append(g, mark);
        }
      }
      appendNumbers(g, id, caption);
    } finally {
      if (depiction !== mol) depiction.delete();
      mol.delete();
    }
  }
  function appendNumbers(
    g: FigureGroup,
    id: string,
    caption?: Placement["caption"],
  ) {
    const local = reference.numbers?.[id];
    const numbers = caption
      ? figureLabelLines(local ?? caption.number, caption.name)
      : local
        ? figureLabelLines(local, participantNames[id])
        : figureNumbers[id];
    if (numbers?.length) {
      const bounds = ctx.box(g);
      const group = element("g", { "data-number": `${id}:number` });
      ctx.append(g, group);
      let bottom = bounds.y + bounds.height + B * 0.55;
      for (const [index, number] of numbers.entries()) {
        const e = label(
          {
            x: bounds.x + bounds.width / 2,
            y: bottom,
          },
          number,
          "var(--chemical-number-font)",
        );
        ctx.set(e, "data-label", `${id}:number:${index}`);
        ctx.append(group, e);
        bottom += ctx.box(e).height + B * 0.15;
      }
    }
    if (caption)
      appendQuantities(g, id, [
        ...(caption.yield ? [`(${caption.yield})`] : []),
        ...(caption.note ? [caption.note] : []),
      ]);
  }
  function appendQuantities(group: FigureGroup, id: string, parts: string[]) {
    if (!parts.length) return;
    const number = ctx.nodes(
      group,
      (node) => ctx.data(node, "number") === id + ":number",
    )[0];
    const box = ctx.box(number ?? group);
    const quantities = element("g", { "data-quantity": id + ":quantity" });
    ctx.append(group, quantities);
    let y = box.y + box.height + B * 0.42;
    for (const [index, text] of parts.entries()) {
      const e = label(
        { x: box.x + box.width / 2, y },
        text,
        "var(--chemical-number-font)",
      );
      ctx.set(e, "data-label", `${id}:quantity:${index}`);
      ctx.append(quantities, e);
      y += ctx.box(e).height + B * 0.15;
    }
  }
  function encloseFocus(
    f: Focus | undefined,
    prefix: string,
    parent: FigureGroup,
    hidden = new Set<string>(),
  ) {
    for (const [i, group] of [f?.primary, ...(f?.supporting ?? [])].entries()) {
      const visible = (a: AtomRef) =>
        a.molecule.startsWith(prefix) &&
        !hidden.has(a.molecule.slice(prefix.length));
      const atoms = group?.atoms?.filter(visible);
      const bonds = group?.bonds?.filter((pair) => pair.every(visible));
      if (!atoms?.length && !bonds?.length) continue;
      drawEnclosure(
        { id: `${prefix}focus:${i}`, atoms, bonds },
        atomPoints,
        parent,
        ctx,
        atomBonds,
        i === 0 ? "primary" : "supporting",
      );
    }
  }
  function addHeading(group: FigureGroup, id: string, title: string) {
    const bounds = ctx.box(group);
    const font = "var(--chemical-caption-font)";
    const heading = wrapFigureText(
      [title],
      Math.max(bounds.width, 8 * B),
      (text) => ctx.textWidth(`**${text}**`, font),
      { breakHan: true },
    );
    let y = bounds.y - B * 0.4;
    for (const [index, line] of [...heading].reverse().entries()) {
      const node = label(
        { x: bounds.x + bounds.width / 2, y: 0 },
        `**${line}**`,
        font,
      );
      const box = ctx.box(node);
      ctx.set(node, "y", String(y - box.y - box.height));
      ctx.setData(node, "label", id + ":title:" + index);
      ctx.append(group, node);
      y -= box.height + B * 0.15;
    }
  }
  function arrowText(
    parent: FigureGroup,
    id: string,
    a: Point,
    b: Point,
    above: string[],
    below: string[],
    options: {
      font?: string;
      side?: "left" | "right";
      x?: number;
      top?: number;
      bottom?: number;
      verticalTop?: number;
      ink?: string;
      heads?: Point[][];
    } = {},
  ) {
    const font = options.font ?? "var(--chemical-caption-font)";
    const gap = parseFloat(ctx.resolve(font)) / 4;
    const vertical = Math.abs(a.y - b.y) > Math.abs(a.x - b.x);
    const left = options.side === "left";
    const center = options.x ?? (a.x + b.x) / 2;
    const offset = verticalArrowLabelOffset(B);
    let cursor = options.verticalTop ?? Math.min(a.y, b.y) + B * 0.3;
    for (const [lines, sign] of [
      [above, -1],
      [below, 1],
    ] as const) {
      const upward = sign < 0 && !vertical;
      if (!vertical)
        cursor =
          (upward
            ? (options.top ?? Math.min(a.y, b.y))
            : (options.bottom ?? Math.max(a.y, b.y))) +
          sign * gap;
      for (const [index, text] of (upward
        ? [...lines].reverse()
        : lines
      ).entries()) {
        const i = upward ? lines.length - 1 - index : index;
        const node = label({ x: center, y: 0 }, text, font);
        const box = ctx.box(node);
        if (vertical)
          ctx.set(
            node,
            "x",
            String(center + (left ? -1 : 1) * (offset + box.width / 2)),
          );
        ctx.set(node, "y", String(cursor - box.y - (upward ? box.height : 0)));
        if (
          !vertical &&
          options.heads?.some((head) => boxOverlapsPolygon(ctx.box(node), head))
        ) {
          const ys = options.heads.flatMap((head) => head.map(({ y }) => y));
          cursor = upward ? Math.min(...ys) - gap : Math.max(...ys) + gap;
          ctx.set(
            node,
            "y",
            String(cursor - box.y - (upward ? box.height : 0)),
          );
        }
        ctx.setData(node, "label", `${id}:${sign}:${i}`);
        if (options.ink) ctx.setStyle(node, "fill", options.ink);
        ctx.append(parent, node);
        cursor += (upward ? -1 : 1) * (box.height + gap);
      }
    }
  }
  async function scene(
    s: Scene,
    prefix = "",
    parent: FigureGroup = svg,
    override?: Focus,
    hidden = new Set<string>(),
    others = new Set<string>(),
  ) {
    if (override && (prefix || graphEdges.some(([, arrow]) => arrow.via))) {
      const placements = new Set(s.molecules.map(({ id }) => prefix + id));
      const arrows = new Set(s.arrows?.map(({ id }) => prefix + id));
      const within = (ref: AtomRef) => placements.has(ref.molecule);
      const select = (group: FocusGroup) => {
        const atoms = group.atoms?.filter(within);
        const bonds = group.bonds?.filter((pair) => pair.every(within));
        const selected = group.arrows?.filter((id) => arrows.has(id));
        if (atoms?.length || bonds?.length || selected?.length)
          return { atoms, bonds, arrows: selected };
      };
      const primary = override.primary && select(override.primary);
      const supporting = override.supporting?.flatMap(
        (group) => select(group) ?? [],
      );
      override =
        primary || supporting?.length ? { primary, supporting } : undefined;
    }
    const f = override ?? prefixedFocus(s.focus, prefix);
    validateSceneChemistry(toolkit, library, s, entry.id);
    if (override) {
      const group = (g: NonNullable<Focus["primary"]>) => ({
        atoms: g.atoms
          ?.filter((a) => a.molecule.startsWith(prefix))
          .map((a) => ({ ...a, molecule: a.molecule.slice(prefix.length) })),
        bonds: g.bonds
          ?.filter((pair) => pair.every((a) => a.molecule.startsWith(prefix)))
          .map(
            (pair) =>
              pair.map((a) => ({
                ...a,
                molecule: a.molecule.slice(prefix.length),
              })) as [AtomRef, AtomRef],
          ),
      });
      validateSceneChemistry(
        toolkit,
        library,
        {
          ...s,
          focus: {
            primary: override.primary && group(override.primary),
            supporting: override.supporting?.map(group),
          },
        },
        entry.id,
      );
    }
    const markerArrows = (s.arrows ?? []).filter(
      ({ from }) => from.kind === "charge" || from.kind === "radical",
    );
    const savedPoints: Record<string, Point> = {};
    for (const p of markerArrows.length ? s.molecules : []) {
      let c = library[p.compound];
      if (c.kind !== "compound") continue;
      const layout = p.variant ? c.variants![p.variant] : c.layout;
      c = compoundView(toolkit, c, layout);
      const coords = placedCoordinates(toolkit, c, layout, p.rotate, p.mirror);
      c.atomIds.forEach(
        (atom, i) =>
          (savedPoints[key({ molecule: prefix + p.id, atom })] = {
            x: (p.at.x + coords[i].x) * B,
            y: (p.at.y + coords[i].y) * B,
          }),
      );
    }
    const chargeAims: Record<string, Point> = {};
    const deferredCharges: ((priority: boolean) => void)[] = [];
    const explicitRadicals = new Set(
      (s.labels ?? [])
        .filter((label) => label.kind === "radical")
        .map((label) =>
          key({ ...label.at, molecule: prefix + label.at.molecule }),
        ),
    );
    for (const a of markerArrows) {
      const from = a.from,
        to = a.to;
      const source =
        from.kind === "charge" || from.kind === "radical" ? from.at : undefined;
      if (!source) continue;
      const targets =
        to.kind === "lonePair"
          ? [s.labels!.find((l) => l.id === to.label)!.at]
          : "at" in to
            ? [to.at]
            : to.atoms;
      const points = targets.map(
        (at) => savedPoints[key({ ...at, molecule: prefix + at.molecule })],
      );
      chargeAims[key({ ...source, molecule: prefix + source.molecule })] = {
        x: points.reduce((sum, p) => sum + p.x, 0) / points.length,
        y: points.reduce((sum, p) => sum + p.y, 0) / points.length,
      };
    }
    for (const p of s.molecules) {
      const c = library[p.compound];
      if (c?.kind === "conformation") {
        const g = element("g", {
          "data-molecule": prefix + p.id,
          "data-compound": c.id,
          transform: `translate(${p.at.x * B} ${p.at.y * B})`,
        });
        ctx.append(g, conformationGeometry(c, ctx, prefix + p.id));
        appendNumbers(g, prefix + p.id, p.caption);
        ctx.append(parent, g);
        continue;
      }
      if (c?.kind !== "compound")
        throw new Error(`Missing compound ${p.compound}`);
      const layout = p.variant ? c.variants?.[p.variant] : c.layout;
      if (!layout) throw new Error(`Missing variant ${p.variant}`);
      const protectedAtoms = new Map<string, "atom" | "bond">();
      const protect = (ref: AtomRef, use: "atom" | "bond" = "atom") => {
        if (ref.molecule === p.id && protectedAtoms.get(ref.atom) !== "bond")
          protectedAtoms.set(ref.atom, use);
      };
      for (const label of s.labels ?? []) protect(label.at);
      for (const arrow of s.arrows ?? [])
        for (const anchor of [arrow.from, arrow.to]) {
          if ("at" in anchor) protect(anchor.at);
          else if ("atoms" in anchor)
            for (const ref of anchor.atoms)
              protect(ref, anchor.kind === "formingBond" ? "atom" : "bond");
        }
      for (const selection of [
        s.focus?.primary,
        ...(s.focus?.supporting ?? []),
        ...(s.enclose ?? []),
        s.changes,
      ]) {
        selection?.atoms?.forEach((atom) => protect(atom));
        selection?.bonds?.forEach((bond) =>
          bond.forEach((atom) => protect(atom, "bond")),
        );
      }
      for (const selection of [
        override?.primary,
        ...(override?.supporting ?? []),
      ]) {
        const protectOverride = (ref: AtomRef) => {
          if (ref.molecule === prefix + p.id)
            protect({ ...ref, molecule: p.id });
        };
        selection?.atoms?.forEach(protectOverride);
        selection?.bonds?.forEach((bond) => {
          for (const ref of bond)
            if (ref.molecule === prefix + p.id)
              protect({ ...ref, molecule: p.id }, "bond");
        });
      }
      Object.keys(layout.atomNumbers ?? {}).forEach((atom) =>
        protect({ molecule: p.id, atom }),
      );
      await molecule(
        c,
        layout,
        prefix + p.id,
        p.at,
        p.rotate,
        p.mirror,
        prefixedFocus({ primary: s.changes }, prefix)?.primary,
        parent,
        p.bracket,
        chargeAims,
        deferredCharges,
        explicitRadicals,
        ((options.scene ||
          (graph && !graphEdges.length) ||
          reference.frame !== undefined) &&
          (s.molecules.length > 1 || c.smiles.includes("."))) ||
          others.has(p.id),
        protectedAtoms,
        p.caption,
      );
    }
    const atom = (a: AtomRef) => {
      const p =
        atomPoints[key({ molecule: prefix + a.molecule, atom: a.atom })];
      if (!p) throw new Error(`Unknown atom ${key(a)}`);
      return p;
    };
    const arrows = s.arrows ?? [];
    const glyphBoxes = (at: AtomRef) => {
      const id = key({ molecule: prefix + at.molecule, atom: at.atom });
      const labels = ctx.nodes(
        parent,
        (node) => ctx.data(node, "label") === id,
      );
      const anchors = labels.filter(
        (node) => node.attributes["data-element-anchor"] === "true",
      );
      return (anchors.length ? anchors : labels).map((e) => {
        const b = ctx.box(e),
          m = ctx.relativeMatrix(e, parent);
        const p = transformPoint({ x: b.x, y: b.y }, m),
          q = transformPoint({ x: b.x + b.width, y: b.y + b.height }, m);
        return { left: p.x, top: p.y, right: q.x, bottom: q.y };
      });
    };
    const labelClearance = (at: AtomRef, angle: number, gap = B * 0.1) => {
      const origin = atom(at),
        direction = toward(angle, 1);
      let distance = gap;
      for (const box of glyphBoxes(at)) {
        let enter = -Infinity,
          exit = Infinity;
        for (const [start, delta, min, max] of [
          [origin.x, direction.x, box.left, box.right],
          [origin.y, direction.y, box.top, box.bottom],
        ]) {
          if (Math.abs(delta) < 1e-8) {
            if (start < min || start > max) {
              exit = -Infinity;
              break;
            }
          } else {
            const a = (min - start) / delta,
              b = (max - start) / delta;
            enter = Math.max(enter, Math.min(a, b));
            exit = Math.min(exit, Math.max(a, b));
          }
        }
        if (exit >= Math.max(enter, 0))
          distance = Math.max(distance, exit + gap);
      }
      return distance;
    };
    const location = (a: Anchor): Point => {
      if (a.kind === "lonePair")
        return atom(s.labels!.find((l) => l.id === a.label)!.at);
      if ("at" in a) return atom(a.at);
      const p = atom(a.atoms[0]),
        q = atom(a.atoms[1]);
      return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    };
    for (const drawCharges of deferredCharges) drawCharges(true);
    const labels = [...(s.labels ?? [])].sort((a, b) => {
      const priority = (l: typeof a) => {
        const source = arrows.some((arrow) =>
          arrow.from.kind === "lonePair"
            ? arrow.from.label === l.id
            : arrow.from.kind === "radical" && key(arrow.from.at) === key(l.at),
        );
        return (
          (source ? 4 : 0) +
          (l.kind === "radical" ? 2 : l.kind === "lonePair" ? 1 : 0)
        );
      };
      return priority(b) - priority(a);
    });
    for (const l of labels) {
      if (hidden.has(l.at.molecule)) continue;
      if (
        l.kind === "radical" &&
        radicalChargeOwners.has(
          key({ ...l.at, molecule: prefix + l.at.molecule }),
        )
      )
        continue;
      let p = plus(atom(l.at), mul(l.offset, B));
      let dotAngle = l.angle ?? 0;
      if (
        (l.kind === "lonePair" || l.kind === "radical") &&
        !l.offset.x &&
        !l.offset.y
      ) {
        const arrow = s.arrows?.find((a) =>
          a.from.kind === "lonePair"
            ? a.from.label === l.id
            : a.from.kind === "radical" && key(a.from.at) === key(l.at),
        );
        const origin = atom(l.at),
          target = arrow
            ? location(arrow.to)
            : { x: origin.x + B, y: origin.y };
        const aim =
          (Math.atan2(target.y - origin.y, target.x - origin.x) * 180) /
          Math.PI;
        const owner = key({
          molecule: prefix + l.at.molecule,
          atom: l.at.atom,
        });
        const directions = atomBonds.flatMap(([a, b]) => {
          if (a !== owner && b !== owner) return [];
          const p = atomPoints[a === owner ? b : a];
          return [
            (Math.atan2(p.y - origin.y, p.x - origin.x) + 2 * Math.PI) %
              (2 * Math.PI),
          ];
        });
        for (const node of ctx.nodes(
          parent,
          (n) =>
            n.kind === "group" &&
            (n.attributes["data-owner"] === owner ||
              n.attributes["data-charge-owner"] === owner),
        )) {
          const box = ctx.inkBox(node, parent);
          directions.push(
            (Math.atan2(
              box.y + box.height / 2 - origin.y,
              box.x + box.width / 2 - origin.x,
            ) +
              2 * Math.PI) %
              (2 * Math.PI),
          );
        }
        directions.sort((a, b) => a - b);
        const gaps = directions.map((a, i) => {
          const size = (directions[i + 1] ?? directions[0] + 2 * Math.PI) - a;
          return { angle: ((a + size / 2) * 180) / Math.PI, size };
        });
        gaps.sort((a, b) =>
          arrow
            ? Math.cos(radians(b.angle - aim)) -
              Math.cos(radians(a.angle - aim))
            : b.size - a.size,
        );
        const angle = gaps[0]?.angle ?? (arrow ? aim : -45);
        dotAngle = angle + 90;
        if (l.kind === "radical") {
          p = plus(
            origin,
            toward(
              angle,
              labelClearance(l.at, angle, radicalRadius + B * 0.16),
            ),
          );
        } else {
          const owner = glyphBoxes(l.at),
            radius = pairRadius,
            gap = token("--chemical-line"),
            position = (degrees: number) => {
              const direction = toward(degrees, 1);
              return plus(
                origin,
                mul(
                  direction,
                  lonePairDistance(origin, direction, radius, gap, owner),
                ),
              );
            },
            labels = [...labelBoxes(parent, ctx).values()],
            bonds = ctx
              .nodes(parent)
              .filter((node) => node.kind === "path")
              .filter((node) => ctx.data(node, "bond") !== undefined)
              .map((node) => {
                const matrix = ctx.relativeMatrix(node, parent);
                return {
                  contours: pathContours(node.d, matrix),
                  paint: node.paint,
                  scale: Math.hypot(matrix[0], matrix[1]),
                };
              });
          const clear = (degrees: number) => {
            const centre = position(degrees),
              dx =
                radius * 2 * Math.abs(Math.cos(radians(degrees + 90))) + radius,
              dy =
                radius * 2 * Math.abs(Math.sin(radians(degrees + 90))) + radius,
              box = rectangle(centre.x - dx, centre.y - dy, 2 * dx, 2 * dy);
            return (
              !labels.some(
                (other) =>
                  box.left <= other.right &&
                  box.right >= other.left &&
                  box.top <= other.bottom &&
                  box.bottom >= other.top,
              ) &&
              !bonds.some((bond) =>
                inkIntersectsBox(
                  bond.contours,
                  box,
                  bond.paint.stroke === "none"
                    ? 0
                    : bond.paint.strokeWidth * bond.scale,
                  bond.paint.fill !== "none",
                ),
              )
            );
          };
          const aimed = arrow ? position(aim) : undefined;
          // Leave a bond length for an arrow departing toward the target.
          const facing =
            aimed &&
            Math.hypot(aimed.x - target.x, aimed.y - target.y) >= B &&
            clear(aim)
              ? aim
              : angle;
          p = position(facing);
          dotAngle = facing + 90;
          if (!clear(facing)) {
            search: for (let turn = 10; turn <= 180; turn += 10)
              for (const sign of [1, -1]) {
                const candidate = angle + sign * turn;
                if (!clear(candidate)) continue;
                p = position(candidate);
                dotAngle = candidate + 90;
                break search;
              }
          }
        }
      }
      // Formal graph charges own their displayed circled signs. A scene
      // declaration names the existing anchor without redrawing it.
      if (l.kind === "charge") {
        const native = ctx.nodes(
          parent,
          (node) =>
            ctx.data(node, "chargeOwner") ===
            key({ molecule: prefix + l.at.molecule, atom: l.at.atom }),
        )[0];
        if (!native) throw new Error(`No displayed charge at ${key(l.at)}`);
        continue;
      }
      const g = element("g", {
        "data-label": prefix + l.id,
        "data-owner": key({ ...l.at, molecule: prefix + l.at.molecule }),
        ...(l.kind === "radical"
          ? {
              "data-radical-owner": key({
                ...l.at,
                molecule: prefix + l.at.molecule,
              }),
            }
          : {}),
      });
      ctx.append(parent, g);
      if (l.kind === "lonePair" || l.kind === "radical") {
        for (const dx of l.kind === "radical"
          ? [0]
          : [-2 * pairRadius, 2 * pairRadius])
          ctx.append(
            g,
            element("circle", {
              cx: p.x + dx * Math.cos(radians(dotAngle)),
              cy: p.y + dx * Math.sin(radians(dotAngle)),
              r: l.kind === "radical" ? radicalRadius : pairRadius,
              fill: "var(--chemical-ink)",
            }),
          );
      } else {
        ctx.append(g, label(p, l.text ?? ""));
        spaceAtomNumber(g, parent, atom(l.at), ctx);
      }
    }
    for (const drawCharges of deferredCharges) drawCharges(false);
    const focused = focusKeys(f);
    const refs = (a: Anchor): AtomRef[] =>
      a.kind === "lonePair"
        ? [s.labels!.find((l) => l.id === a.label)!.at]
        : "at" in a
          ? [a.at]
          : a.atoms;
    const arrowAtoms: Record<string, ArrowAtom> = {};
    for (const placement of s.molecules) {
      if (hidden.has(placement.id)) continue;
      const owner = prefix + placement.id + ":";
      for (const [id, point] of Object.entries(atomPoints))
        if (id.startsWith(owner) && arrowVisible[id])
          arrowAtoms[id] = { point, labelled: arrowLabels[id] };
    }
    const marks: Record<string, { point: Point; radius: number }> = {};
    for (const node of ctx.nodes(
      parent,
      (node) =>
        node.kind === "group" && ctx.data(node, "chargeOwner") !== undefined,
    )) {
      const id = ctx.data(node, "chargeOwner"),
        center: Point = JSON.parse(ctx.data(node, "chargeCenter"));
      marks[id] = {
        point: transformPoint(center, ctx.relativeMatrix(node, parent)),
        radius: Number(ctx.data(node, "chargeRadius")),
      };
    }
    const intents: ArrowIntent[] = arrows
      .filter(
        (a) =>
          ![...refs(a.from), ...refs(a.to)].every((at) =>
            hidden.has(at.molecule),
          ),
      )
      .map((arrow) => {
        const endpoint = (a: Anchor) => {
          const ids = refs(a).map((at) =>
            key({ ...at, molecule: prefix + at.molecule }),
          );
          const origin = location(a);
          const label =
            a.kind === "lonePair"
              ? ctx.nodes(
                  parent,
                  (n) =>
                    n.kind === "group" &&
                    n.attributes["data-label"] === prefix + a.label,
                )[0]
              : a.kind === "radical"
                ? ctx.nodes(
                    parent,
                    (n) => n.attributes["data-radical-owner"] === ids[0],
                  )[0]
                : undefined;
          const box = label && ctx.inkBox(label, parent);
          const mark =
            a.kind === "charge"
              ? marks[ids[0]]
              : box
                ? {
                    point: {
                      x: (box.left + box.right) / 2,
                      y: (box.top + box.bottom) / 2,
                    },
                    radius: Math.max(box.width, box.height) / 2,
                  }
                : undefined;
          if (a.kind === "charge" && !mark)
            throw new Error(`No displayed charge at ${ids[0]}`);
          return {
            kind: a.kind,
            atoms: ids,
            point: origin,
            ...(mark ? { mark } : {}),
          };
        };
        return { arrow, from: endpoint(arrow.from), to: endpoint(arrow.to) };
      });
    const electronLabels = new Set(
      (s.labels ?? [])
        .filter((l) => l.kind === "lonePair" || l.kind === "radical")
        .map((l) => prefix + l.id),
    );
    const groupedBoxes = new Map<
      string,
      import("./electron-arrows.ts").ArrowBox
    >();
    for (const node of ctx.nodes(
      parent,
      (node) =>
        ctx.data(node, "label") !== undefined &&
        !electronLabels.has(ctx.data(node, "label")) &&
        ctx.data(node, "chargeOwner") === undefined,
    )) {
      const id = ctx.data(node, "label");
      if (!arrowAtoms[id]) continue;
      const box = ctx.inkBox(node, parent),
        previous = groupedBoxes.get(id);
      groupedBoxes.set(id, {
        atom: id,
        left: Math.min(previous?.left ?? Infinity, box.left),
        right: Math.max(previous?.right ?? -Infinity, box.right),
        top: Math.min(previous?.top ?? Infinity, box.top),
        bottom: Math.max(previous?.bottom ?? -Infinity, box.bottom),
      });
    }
    const boxes = [...groupedBoxes.values()];
    const visibleBonds = atomBonds.filter(
      ([a, b]) => arrowAtoms[a] && arrowAtoms[b],
    );
    const bondLengths = visibleBonds
      .map(([a, b]) =>
        Math.hypot(
          arrowAtoms[a].point.x - arrowAtoms[b].point.x,
          arrowAtoms[a].point.y - arrowAtoms[b].point.y,
        ),
      )
      .sort((a, b) => a - b);
    const arrowBond = bondLengths.length
      ? Math.min(B, bondLengths[Math.floor(bondLengths.length / 2)])
      : B;
    const shapes = intents.length
      ? electronArrowShapes(
          intents,
          arrowAtoms,
          visibleBonds,
          boxes,
          arrowBond,
          (token("--chemical-font") * arrowBond) / B,
          marks,
          bondTraces(parent, ctx).map((trace) => ({
            points: trace.points,
            width: trace.width,
            filled: trace.filled,
            atoms: (ctx.data(trace.el, "atoms") ?? "").split(" "),
          })),
        )
      : [];
    for (const [index, intent] of intents.entries()) {
      const a = intent.arrow,
        electrons = a.electrons,
        shape = shapes[index];
      if (!shape) continue;
      if (a.from.kind === "lonePair") {
        const labelId = prefix + a.from.label;
        const group = ctx
          .nodes(parent, (node) => ctx.data(node, "label") === labelId)
          .find((node) => node.kind === "group");
        if (group?.kind === "group" && shape.lonePair) {
          group.children = [];
          const { point, direction, radius: r } = shape.lonePair;
          for (const sign of [-1, 1])
            ctx.append(
              group,
              element("circle", {
                cx: point.x - direction.y * sign * r * 2,
                cy: point.y + direction.x * sign * r * 2,
                r,
                fill: "var(--chemical-ink)",
              }),
            );
        }
      }
      const ink =
        s.comparison && a.tone === "comparison"
          ? "var(--chemical-comparison)"
          : focused.arrows.has(prefix + a.id)
            ? "var(--chemical-focus)"
            : focused.supportArrows.has(prefix + a.id)
              ? "var(--chemical-support)"
              : "var(--chemical-focus)";
      const path = stroke(
        element("path", {
          d: shape.shaft,
          "data-curve-points": JSON.stringify(shape.points),
          "stroke-linecap": "round",
          "data-electron-arrow": prefix + a.id,
          "data-prefix": prefix,
          "data-from": JSON.stringify(a.from),
          "data-to": JSON.stringify(a.to),
          "data-electrons": electrons,
        }),
        ink,
        "var(--chemical-arrow-line)",
      );
      ctx.append(
        parent,
        path,
        element("path", {
          d: shape.head,
          "data-head-points": JSON.stringify(shape.vertices),
          fill: ink,
          stroke: "none",
          "data-arrow-head": prefix + a.id,
        }),
      );
    }
    for (const a of s.reactionArrows ?? []) {
      if (a.kind === "none") continue;
      const p = mul(a.from, B),
        q = mul(a.to, B);
      const ink =
        s.comparison && a.tone === "comparison"
          ? "var(--chemical-comparison)"
          : "var(--chemical-ink)";
      const heads: Point[][] = [];
      const draw = (
        start: Point,
        end: Point,
        controls?: Point[],
        half = false,
      ) => {
        const shape = solidArrow(start, end, B, controls, half);
        heads.push(shape.vertices);
        ctx.append(
          parent,
          stroke(
            element("path", {
              d: shape.shaft,
              "data-curve-points": JSON.stringify(shape.points),
              "stroke-linecap": "butt",
              "data-reaction-arrow": prefix + a.id,
            }),
            ink,
            "var(--chemical-reaction-line)",
          ),
          element("path", {
            d: shape.head,
            fill: ink,
            stroke: "none",
            "data-head-points": JSON.stringify(shape.vertices),
            "data-reaction-head": prefix + a.id,
          }),
        );
      };
      const theta = Math.atan2(q.y - p.y, q.x - p.x);
      if (a.kind === "equilibrium") {
        const off = {
          x: Math.sin(theta) * B * 0.08,
          y: -Math.cos(theta) * B * 0.08,
        };
        for (const direction of [1, -1]) {
          const start = direction === 1 ? p : q,
            end = direction === 1 ? q : p;
          const p0 = plus(start, mul(off, direction)),
            p1 = plus(end, mul(off, direction));
          draw(p0, p1, undefined, true);
        }
      } else if (a.kind === "retro") {
        const n = {
          x: -Math.sin(theta) * B * 0.1,
          y: Math.cos(theta) * B * 0.1,
        };
        const base = {
          x: q.x - Math.cos(theta) * B * 0.3,
          y: q.y - Math.sin(theta) * B * 0.3,
        };
        ctx.append(
          parent,
          stroke(
            element("path", {
              d: `M${p.x + n.x} ${p.y + n.y}L${base.x + n.x} ${base.y + n.y} M${p.x - n.x} ${p.y - n.y}L${base.x - n.x} ${base.y - n.y} M${base.x + 2 * n.x} ${base.y + 2 * n.y}L${q.x} ${q.y}L${base.x - 2 * n.x} ${base.y - 2 * n.y}`,
              "data-reaction-arrow": prefix + a.id,
            }),
            ink,
            "var(--chemical-reaction-line)",
          ),
        );
      } else {
        draw(
          p,
          q,
          a.controls?.map((v) => mul(v, B)),
        );
        if (a.kind === "resonance") draw(q, p);
      }
      arrowText(parent, prefix + a.id, p, q, a.above ?? [], a.below ?? [], {
        heads,
        ink,
      });
    }
    for (const [i, box] of (s.captionBoxes ?? []).entries()) {
      const e = element("path", {
        d: `M${box.at.x * B} ${box.at.y * B}h${box.width * B}v${box.height * B}h${-box.width * B}Z`,
        "data-caption-box": prefix + i,
      });
      ctx.setStyle(e, "fill", "var(--chemical-panel-fill)");
      if (box.border) {
        ctx.setStyle(e, "stroke", "var(--chemical-panel-stroke)");
        ctx.setStyle(e, "strokeWidth", "var(--chemical-panel-line)");
      }
      ctx.append(parent, e);
    }
    for (const [i, c] of (s.captions ?? []).entries()) {
      const e = label(
        mul(c.at, B),
        c.text,
        c.text === "+"
          ? "var(--chemical-plus-font)"
          : "var(--chemical-caption-font)",
        c.align ?? "middle",
      );
      ctx.setData(e, "label", prefix + "caption:" + i);
      if (s.comparison && c.tone === "comparison")
        ctx.setStyle(e, "fill", "var(--chemical-comparison)");
      if (c.tone === "yield") {
        ctx.setStyle(e, "fill", "var(--chemical-yield)");
        ctx.setStyle(e, "fontWeight", "700");
      }
      ctx.append(parent, e);
    }
    for (const b of s.partialBonds ?? []) {
      const p = atom(b.atoms[0]),
        q = atom(b.atoms[1]);
      ctx.append(
        parent,
        stroke(
          element("path", {
            d: `M${p.x} ${p.y}L${q.x} ${q.y}`,
            "stroke-dasharray": "4 3",
            "data-partial-bond": "true",
          }),
        ),
      );
    }
    for (const enclosure of s.enclose ?? []) {
      const refs = [
        ...(enclosure.atoms ?? []),
        ...(enclosure.bonds ?? []).flat(),
      ];
      if (refs.some((a) => hidden.has(a.molecule))) continue;
      const prefixed = (a: AtomRef) => ({
        ...a,
        molecule: prefix + a.molecule,
      });
      drawEnclosure(
        {
          ...enclosure,
          id: prefix + enclosure.id,
          atoms: enclosure.atoms?.map(prefixed),
          bonds: enclosure.bonds?.map(([a, b]) => [prefixed(a), prefixed(b)]),
        },
        atomPoints,
        parent,
        ctx,
        atomBonds,
      );
    }
    encloseFocus(f, prefix, parent, hidden);
    if (s.transitionState) {
      ctx.append(
        parent,
        stroke(
          element("path", {
            d: `M14 12H7V${s.height * B - 12}H14 M${s.width * B - 14} 12H${s.width * B - 7}V${s.height * B - 12}H${s.width * B - 14}`,
          }),
        ),
        label({ x: s.width * B - 10, y: 5 }, "‡"),
      );
    }
  }
  async function drawTransformation(
    id: string,
    edge: GraphArrow & { drawing: NonNullable<GraphArrow["drawing"]> },
    prefix = "",
    parent: FigureGroup = svg,
    view?: ArrowPlacement,
  ) {
    const source = {
      ...edge.drawing,
      reactants: appearances(edge.from),
      products: appearances(edge.to),
      title: edge.title ?? entry.title,
    };
    const r = view?.placements
      ? {
          ...source,
          reagents: view.reagents ?? source.reagents,
          conditions: view.conditions ?? source.conditions,
          reagentPosition: "above-arrow" as const,
          reactants: source.reactants.map((p) =>
            view.boxes?.includes(p.id)
              ? { ...p, position: "above-arrow" as const }
              : p,
          ),
          arrow: view.arrow ?? source.arrow,
          scene: {
            ...source.scene,
            molecules: source.scene.molecules.map((m) => ({
              ...m,
              at: view.placements![m.id] ?? m.at,
            })),
            captions: source.scene.captions?.filter((c) => c.text !== "+"),
          },
        }
      : source;
    const sequence = arrowViaPanels(edge, r.scene);
    const endpoints = [sequence.start, sequence.end].filter(
      (panel) => panel !== undefined,
    );
    const merged = endpoints.length
      ? mergeBoundAnnotations(r.scene, prefix, reference.focus, endpoints)
      : undefined;
    const hidden = new Set(
      Object.entries(view?.display ?? {})
        .filter(
          ([id, display]) => display === "hidden" && !merged?.annotated.has(id),
        )
        .map(([id]) => id),
    );
    await scene(
      merged?.scene ?? r.scene,
      prefix,
      parent,
      merged?.focus ?? reference.focus,
      hidden,
      new Set(r.reactants.filter((p) => p.other).map((p) => p.id)),
    );
    for (const [alias, placement] of merged?.aliases ?? [])
      for (const [id, point] of Object.entries(atomPoints))
        if (id.startsWith(placement + ":"))
          atomPoints[alias + id.slice(placement.length)] = point;
    const routePoints = [r.arrow.from, ...(r.arrow.points ?? []), r.arrow.to];
    const a = mul(routePoints.at(-2)!, B),
      b = mul(r.arrow.to, B);
    const overhead = [...r.reactants, ...r.products]
      .filter(
        (p) => p.position === "above-arrow" || p.position === "below-arrow",
      )
      .map((p) => {
        const group = ctx
          .nodes(parent, (node) => ctx.data(node, "molecule") === prefix + p.id)
          .filter((node) => node.kind === "group")[0]!;
        const box = ctx.box(group);
        const shift = group.transform;
        const bounds = {
          x: box.x + shift[4],
          y: box.y + shift[5],
          width: box.width,
          height: box.height,
        };
        const pad = B * 0.35;
        ctx.append(
          parent,
          stroke(
            element("path", {
              d: `M${bounds.x - pad} ${bounds.y - pad}H${bounds.x + bounds.width + pad}V${bounds.y + bounds.height + pad}H${bounds.x - pad}Z`,
              "data-overhead-box": prefix + p.id,
            }),
          ),
        );
        return {
          position: p.position,
          bounds: {
            x: bounds.x - pad,
            y: bounds.y - pad,
            width: bounds.width + 2 * pad,
            height: bounds.height + 2 * pad,
          },
        };
      });
    const vertical = Math.abs(a.y - b.y) > Math.abs(a.x - b.x);
    const direction = vertical ? "down" : a.x > b.x ? "left" : "right";
    const heading = route && r.title !== entry.title ? r.title : undefined;
    const detail =
      options.canvas === "scene"
        ? undefined
        : await prepareVia(
            library,
            edge,
            reference,
            options,
            direction,
            prefix,
            heading,
          );
    let firstEnd = b;
    let lastStart: Point | undefined;
    if (detail) {
      const center = mul(plus(a, b), 0.5);
      const half = vertical
        ? { x: 0, y: detail.height / 2 + B * 0.35 }
        : { x: Math.sign(b.x - a.x) * (detail.width / 2 + B * 0.35), y: 0 };
      firstEnd = plus(center, mul(half, -1));
      lastStart = plus(center, half);
      const shift = {
        x: center.x - detail.width / 2,
        y: center.y - detail.height / 2,
      };
      const group = element("g", {
        "data-step-mechanism": prefix + id,
        transform: `translate(${shift.x} ${shift.y})`,
      });
      if (detail.root.kind === "group")
        ctx.append(group, ...detail.root.children);
      ctx.append(parent, group);
      for (const [id, point] of Object.entries(detail.atomPoints))
        atomPoints[id] = plus(point, shift);
    }
    const opening = sequence.start?.outgoing?.[1];
    const firstKind = opening?.kind ?? r.arrow.kind;
    const lastPanel = sequence.middle.at(-1);
    const outgoing =
      edge.via &&
      Object.entries(edge.via.arrows).find(([, arrow]) =>
        arrow.from.some(({ state }) => state === lastPanel?.id),
      );
    const arrowShape = solidArrow(a, firstEnd, B);
    await scene(
      {
        width: r.scene.width,
        height: r.scene.height,
        molecules: [],
        reactionArrows: [
          {
            id,
            from: mul(a, 1 / B),
            to: mul(firstEnd, 1 / B),
            kind: edge.via && firstKind === "none" ? "forward" : firstKind,
          },
          ...(lastStart && outgoing
            ? [
                {
                  id: outgoing[0],
                  from: mul(lastStart, 1 / B),
                  to: mul(b, 1 / B),
                  kind:
                    outgoing[1].kind === "none" ? "forward" : outgoing[1].kind,
                },
              ]
            : []),
        ],
      },
      prefix,
      parent,
    );
    if (routePoints.length > 2 && r.arrow.kind !== "none")
      ctx.append(
        parent,
        stroke(
          element("path", {
            d: routePoints
              .slice(0, -1)
              .map((p, i) => `${i ? "L" : "M"}${p.x * B} ${p.y * B}`)
              .join(""),
            "data-reaction-arrow": prefix + id,
          }),
        ),
      );
    for (const path of ctx.nodes(
      parent,
      (node) => ctx.data(node, "reactionArrow") === prefix + id,
    )) {
      ctx.setData(path, "reactionId", id);
      ctx.set(path, "aria-label", r.title);
      ctx.set(path, "pointer-events", "bounding-box");
    }
    const reactants = r.reactants
      .filter((p) => !p.position || p.position === "inline")
      .map((p) => r.scene.molecules.find((m) => m.id === p.id)!);
    for (
      let i = 1;
      !view?.display && r.showPlus !== false && i < reactants.length;
      i++
    ) {
      const left = reactants[i - 1].at,
        right = reactants[i].at;
      const mark = label(
        mul(
          r.plusAt?.[i - 1] ?? {
            x: (left.x + right.x) / 2,
            y: (left.y + right.y) / 2,
          },
          B,
        ),
        "+",
        "var(--chemical-plus-font)",
      );
      ctx.set(mark, "data-label", `${prefix}${id}:plus:${i}`);
      ctx.append(parent, mark);
    }
    const textWidth = r.arrow.textWidth * B;
    const conditionFont = options.cardScale
      ? cardConditionFont(options.cardScale)
      : "var(--chemical-caption-font)";
    const wrap = (lines: string[]) =>
      wrapFigureText(lines, textWidth, (text) =>
        ctx.textWidth(text, conditionFont),
      );
    const reagentsBelow = r.reagentPosition === "below-arrow";
    const frameAbove = view?.placements ? [] : (opening?.above ?? []);
    const frameBelow = view?.placements ? [] : (opening?.below ?? []);
    arrowText(
      parent,
      prefix + id + ":condition",
      a,
      firstEnd,
      wrap([...(reagentsBelow ? [] : r.reagents), ...frameAbove]),
      wrap([
        ...(reagentsBelow ? r.reagents : []),
        ...r.conditions,
        ...frameBelow,
      ]),
      {
        font: conditionFont,
        side: r.arrow.side,
        top: Math.min(a.y, firstEnd.y, ...arrowShape.vertices.map((p) => p.y)),
        bottom: Math.max(
          a.y,
          firstEnd.y,
          ...arrowShape.vertices.map((p) => p.y),
          ...overhead
            .filter(({ position }) => position === "below-arrow")
            .map(({ bounds }) => bounds.y + bounds.height),
        ),
        verticalTop: Math.max(
          Math.min(a.y, b.y) + B * 0.3,
          ...overhead.map(({ bounds }) => bounds.y + bounds.height + B * 0.3),
        ),
      },
    );
    if (lastStart && outgoing)
      arrowText(
        parent,
        prefix + outgoing[0],
        lastStart,
        b,
        wrap(outgoing[1].above ?? []),
        wrap(outgoing[1].below ?? []),
        { font: conditionFont, side: r.arrow.side },
      );
    for (const p of [...r.reactants, ...r.products]) {
      if (p.position === "text" || p.position === "none") continue;
      const parts = [
        p.equivalents !== undefined ? `${p.equivalents} eq` : "",
        p.ratio === undefined ? "" : `(${p.ratio})`,
        p.yield === undefined ? "" : `(${p.yield})`,
        p.fraction !== undefined
          ? `(${Number((p.fraction * 100).toFixed(2))}%)`
          : "",
      ].filter(Boolean);
      if (parts.length) {
        const group = ctx
          .nodes(parent, (node) => ctx.data(node, "molecule") === prefix + p.id)
          .filter((node) => node.kind === "group")[0]!;
        appendQuantities(group, prefix + p.id, parts);
      }
    }
    if (view?.display)
      for (const [pid, display] of Object.entries(view.display)) {
        const group = ctx.groups(parent, "molecule", prefix + pid)[0];
        if (!group) continue;
        if (display === "hidden") ctx.remove(group);
        else if (display === "reference")
          for (const child of [...group.children])
            if (ctx.data(child, "number") !== `${prefix}${pid}:number`)
              ctx.remove(child);
      }
  }
  const readableScale = (targetSvg: FigureGroup) =>
    Math.max(
      token("--chemical-min-bond") / B,
      ...[
        ...ctx
          .nodes(
            targetSvg,
            (node) => ctx.data(node, "bondLengths") !== undefined,
          )
          .filter((node) => node.kind === "group"),
      ].flatMap((molecule) => {
        const lengths: number[] = JSON.parse(
          ctx.data(molecule, "bondLengths")!,
        );
        return lengths.length
          ? [token("--chemical-min-bond") / Math.min(...lengths)]
          : [];
      }),
      ...[...ctx.nodes(targetSvg).filter((node) => node.kind === "text")].map(
        (e) =>
          token(
            ctx.data(e, "script") !== undefined
              ? "--chemical-min-script"
              : "--chemical-min-text",
          ) / e.fontSize,
      ),
    );
  const finalizeGeometry = (
    targetSvg: FigureGroup,
    targetWidth: number,
    targetHeight: number,
    targetAtomPoints: Record<string, Point>,
    targetCardPlan?: FigureGeometry["cardPlan"],
    targetCardWidth?: number,
  ): FigureGeometry => {
    let w = targetWidth;
    let h = targetHeight;
    if (entry.footnote && !options.scene && !options.frameFlow) {
      const lines = wrapFigureText(
        entry.footnote.split("\n"),
        w - 3 * B,
        (text) => ctx.textWidth(text, "var(--chemical-caption-font)"),
      );
      let cursor = h + B * 0.4;
      for (const [index, text] of lines.entries()) {
        const note = label(
            { x: B * 1.5, y: 0 },
            text,
            "var(--chemical-caption-font)",
            "start",
          ),
          bounds = ctx.box(note);
        ctx.set(note, "y", String(cursor - bounds.y));
        ctx.setData(note, "label", `${entry.id}:footnote:${index}`);
        ctx.append(targetSvg, note);
        cursor += bounds.height + B * 0.2;
      }
      h = cursor + B * 0.4;
    }
    ctx.set(targetSvg, "viewBox", `0 0 ${w} ${h}`);
    ctx.set(targetSvg, "width", String(w));
    ctx.set(targetSvg, "height", String(h));
    refreshGeometry(targetSvg);
    const geometry: FigureGeometry = {
      format: 1 as const,
      root: targetSvg,
      width: w,
      height: h,
      minimumScale: readableScale(targetSvg),
      atomPoints: targetAtomPoints,
      ...(targetCardPlan && { cardPlan: targetCardPlan }),
    };
    return options.canvas === "scene"
      ? geometry
      : fitFigureCanvas(geometry, targetCardWidth || options.frameFlow ? 0 : B);
  };
  let cardPlans: FigureGeometry["cardPlans"];
  const selectedItems =
    options.items ?? (target ? [target.item] : selectedView?.items);
  const panelList = graph ? graphPanels(graph, selectedItems) : [];
  const staticPanel = graph?.layout?.panel;
  if (options.scene) {
    width = options.scene.width * B;
    height = options.scene.height * B;
    await scene(options.scene);
  } else if (entry.kind === "figure" && reference.frame && !selectedView) {
    throw new Error(`Unknown view ${reference.frame}`);
  } else if (
    staticPanel &&
    (!selectedItems || reference.frame === "overview")
  ) {
    width = staticPanel.width * B;
    height = staticPanel.height * B;
    await scene(staticPanel, "", svg, reference.focus);
  } else if (selectedView && !panelList.length) {
    throw new Error(`View ${reference.frame} has no drawable content`);
  } else if (entry.kind === "conformation") {
    const group = conformationGeometry(entry, ctx);
    ctx.append(svg, group);
    const box = ctx.box(group);
    ctx.set(
      group,
      "transform",
      `translate(${B * 1.5 - box.x} ${B * 1.5 - box.y})`,
    );
    width = box.width + B * 3;
    height = box.height + B * 3;
  } else if (entry.kind === "compound") {
    const l = reference.variant
      ? entry.variants?.[reference.variant]
      : entry.layout;
    if (!l) throw new Error("Unknown layout variant");
    validateSceneChemistry(
      toolkit,
      library,
      {
        width: 1,
        height: 1,
        molecules: [
          {
            id: "compound",
            compound: entry.id,
            variant: reference.variant,
            at: { x: 0, y: 0 },
          },
        ],
        focus: reference.focus,
      },
      entry.id,
    );
    const group = element("g");
    ctx.append(svg, group);
    await molecule(
      entry,
      l,
      "compound",
      { x: 0, y: 0 },
      0,
      false,
      undefined,
      group,
    );
    encloseFocus(reference.focus, "", group);
    const box = ctx.box(group);
    const dx = 1.5 * B - box.x,
      dy = 1.5 * B - box.y;
    ctx.set(group, "transform", `translate(${dx} ${dy})`);
    width = box.width + 3 * B;
    height = box.height + 3 * B;
    for (const p of Object.values(atomPoints)) {
      p.x += dx;
      p.y += dy;
    }
  } else if (
    !reference.frame &&
    (selectedArrow || (graphEdges.length === 1 && !route))
  ) {
    const [id, arrow] = selectedArrow || graphEdges[0];
    width = arrow.drawing.scene.width * B;
    height = arrow.drawing.scene.height * B;
    await drawTransformation(id, arrow, selectedArrow ? "" : id + "/");
  } else if (
    graph &&
    panelList.length &&
    (!graphEdges.length || reference.frame)
  ) {
    if (panelList.length === 1 && !options.frameFlow) {
      const frame = panelList[0];
      width = frame.scene.width * B;
      height = frame.scene.height * B;
      await scene(frame.scene, "", svg, reference.focus);
    } else {
      const panels = new Map<string, { group: FigureGroup; box: FigureRect }>();
      const measures: Record<string, RouteMolecule> = {};
      for (const frame of panelList) {
        const prefix = (options.framePrefix ?? "") + frame.id + "/";
        const internalEdges = graph.groups?.[frame.id]?.edges;
        if (!options.frameFlow)
          for (const [id, number] of Object.entries(reference.numbers ?? {}))
            figureNumbers[id] = figureLabelLines(number);
        const group = element("g", { "data-frame": frame.id });
        ctx.append(svg, group);
        await scene(
          {
            ...frame.scene,
            reactionArrows: frame.scene.reactionArrows?.filter(
              (arrow) =>
                !graph.arrows[arrow.id] || internalEdges?.includes(arrow.id),
            ),
          },
          prefix,
          group,
          reference.focus,
        );
        if (!options.frameFlow || frame.title !== frame.id)
          addHeading(group, prefix + frame.id, frame.title);
        const box = ctx.box(group);
        panels.set(frame.id, { group, box });
        measures[frame.id] = {
          width: box.width,
          top: box.height / 2,
          bottom: box.height / 2,
          label: [],
          text: [],
          structure: true,
        };
      }
      const panelMinimumScale = readableScale(svg);
      const basePanels = options.cardWidths?.length
        ? new Map(
            [...panels.entries()].map(([id, p]) => [
              id,
              { group: structuredClone(p.group), box: p.box },
            ]),
          )
        : undefined;
      const baseAtomPoints = options.cardWidths?.length
        ? structuredClone(atomPoints)
        : undefined;
      const limit = token("--chemical-route-width");
      const panelEdges = panelArrows(graph, panelList);
      const steps = panelEdges.map(([id, arrow]) => ({
        id,
        from: arrow.from.map(({ state }) => ({ id: state })),
        to: arrow.to.map(({ state }) => ({ id: state })),
        above: arrow.above ?? [],
        below: arrow.below ?? [],
        ...(options.frameFlow === "down" && {
          turn: "down" as const,
          reverse: false,
        }),
      }));
      const layoutPanels = async (
        targetSvg: FigureGroup,
        targetPanels: Map<string, { group: FigureGroup; box: FigureRect }>,
        targetAtomPoints: Record<string, Point>,
        targetCardWidth?: number,
      ) => {
        const phone = targetCardWidth === phoneCardWidth;
        // Preserve the approved line lengths for the standalone, reading and wide drawings.
        const captionWidth =
          targetCardWidth === undefined
            ? 576
            : phone
              ? phoneArtworkWidth
              : targetCardWidth === 680
                ? 290.7
                : 320;
        const text = (
          lines: string[],
          scale?: number,
          remainingWidth?: number,
        ) => {
          const font = scale
            ? cardConditionFont(scale)
            : "var(--chemical-caption-font)";
          const maxWidth = remainingWidth ?? captionWidth / (scale ?? 1);
          const wrapped = wrapFigureText(
            lines,
            maxWidth,
            (text) => ctx.textWidth(text, font),
            { balance: true, breakHan: remainingWidth !== undefined },
          );
          const nodes = wrapped.map((line) =>
            label({ x: 0, y: 0 }, line, font),
          );
          return {
            lines: wrapped,
            width: Math.max(0, ...nodes.map((node) => node.advance)),
            height: nodes.reduce(
              (sum, node) => sum + ctx.box(node).height + B * 0.15,
              0,
            ),
          };
        };
        const plan = targetCardWidth
          ? chemicalCardLayout(
              steps,
              measures,
              targetCardWidth,
              B,
              panelMinimumScale,
              text,
              phone ? phoneArtworkWidth : undefined,
            )
          : undefined;
        const resolvedCardPlan = plan
          ? {
              rows: plan.layout.rows,
              scale: plan.scale,
              oversizedFrame: Object.values(measures).some(
                ({ width }) =>
                  width * panelMinimumScale >
                  targetCardWidth! - cardInset(phone),
              ),
            }
          : undefined;
        const layout =
          plan?.layout ??
          (!steps.length
            ? undefined
            : layoutRoute(steps, measures, {
                width:
                  options.frameFlow || panelList.length === 2
                    ? Infinity
                    : limit,
                bond: B,
                gap: token("--chemical-route-gap"),
                serpentine: true,
                text: (lines) => text(lines),
              }));
        if (!layout)
          return {
            width: measures[panelList[0].id].width,
            height: measures[panelList[0].id].top * 2,
            cardPlan: undefined,
          };
        const w = layout.width;
        const h = layout.height;
        const reverse = options.frameFlow === "left";
        const position = (point: Point) =>
          reverse ? { x: w - point.x, y: point.y } : point;
        for (const item of layout.items) {
          if (item.kind === "molecule") {
            const { group, box } = targetPanels.get(item.key!)!;
            const dx = position(item.at).x - box.x - (reverse ? box.width : 0),
              dy = item.at.y - box.height / 2 - box.y;
            ctx.set(group, "transform", `translate(${dx} ${dy})`);
            for (const [id, point] of Object.entries(targetAtomPoints))
              if (id.startsWith((options.framePrefix ?? "") + item.key + "/")) {
                point.x += dx;
                point.y += dy;
              }
          } else if (item.kind === "arrow") {
            const edge = panelEdges.find(([id]) => id === item.step)![1];
            const points = item.points!.map(position);
            await scene(
              {
                width: w / B,
                height: h / B,
                molecules: [],
                reactionArrows: [
                  {
                    id: item.step,
                    from: mul(points.at(-2)!, 1 / B),
                    to: mul(points.at(-1)!, 1 / B),
                    kind: edge.kind ?? "forward",
                  },
                ],
              },
              options.framePrefix ?? "",
              targetSvg,
            );
            arrowText(
              targetSvg,
              `${options.framePrefix ?? ""}${edge.from[0].state}:step`,
              points.at(-2)!,
              points.at(-1)!,
              item.above ?? [],
              item.below ?? [],
              {
                font: plan ? cardConditionFont(plan.scale) : undefined,
                side: item.side,
                x:
                  points[0].x === points.at(-1)!.x
                    ? points[0].x
                    : position(item.at).x,
              },
            );
          }
        }
        return { width: w, height: h, cardPlan: resolvedCardPlan };
      };
      const mainLayout = await layoutPanels(
        svg,
        panels,
        atomPoints,
        options.cardWidth,
      );
      width = mainLayout.width;
      height = mainLayout.height;
      cardPlan = mainLayout.cardPlan;
      if (options.cardWidths?.length && basePanels && baseAtomPoints) {
        cardPlans = [];
        for (const cw of options.cardWidths) {
          const cardSvg = element("g", {
            role: "img",
            "aria-label": entry.title,
            "data-figure": entry.id,
          });
          const clonedPanels = new Map<
            string,
            { group: FigureGroup; box: FigureRect }
          >();
          for (const [id, p] of basePanels.entries()) {
            const clonedGroup = structuredClone(p.group);
            ctx.append(cardSvg, clonedGroup);
            clonedPanels.set(id, { group: clonedGroup, box: p.box });
          }
          const clonedPoints = structuredClone(baseAtomPoints);
          const cardLayout = await layoutPanels(
            cardSvg,
            clonedPanels,
            clonedPoints,
            cw,
          );
          const drawing = finalizeGeometry(
            cardSvg,
            cardLayout.width,
            cardLayout.height,
            clonedPoints,
            cardLayout.cardPlan,
            cw,
          );
          cardPlans.push({
            width: cw,
            ...drawing.cardPlan!,
            geometry: drawing,
          });
        }
      }
    }
  } else if (route) {
    width = route.width * B;
    height = route.height * B;
    for (const [id, arrow] of graphEdges) {
      const view = arrow.placement!;
      const group = element("g", {
        transform: `translate(${view.at.x * B} ${view.at.y * B})`,
        "data-step": id,
      });
      ctx.append(svg, group);
      const prefix = id + "/";
      await drawTransformation(id, arrow, prefix, group, view);
      for (const [key, point] of Object.entries(atomPoints))
        if (key.startsWith(prefix))
          atomPoints[key] = plus(point, mul(view.at, B));
    }
    for (const [index, point] of (route.plusAt ?? []).entries()) {
      const mark = label(mul(point, B), "+", "var(--chemical-plus-font)");
      ctx.setData(mark, "label", `${entry.id}:plus:${index}`);
      ctx.append(svg, mark);
    }
    for (const connection of route.connections ?? [])
      ctx.append(
        svg,
        stroke(
          element("path", {
            d: connection.points
              .map((p, i) => `${i ? "L" : "M"}${p.x * B} ${p.y * B}`)
              .join(""),
            "data-route-edge": connection.id,
          }),
        ),
      );
  }
  if (selectedView) {
    const bounds = ctx.box(svg);
    if (!bounds.width && !bounds.height)
      throw new Error(`View ${reference.frame} has no drawable content`);
  }
  if (options.frameHeading)
    addHeading(
      svg,
      (options.framePrefix ?? "") + entry.id,
      options.frameHeading,
    );
  const geometry = finalizeGeometry(
    svg,
    width,
    height,
    atomPoints,
    cardPlan,
    options.cardWidth,
  );
  if (cardPlans) geometry.cardPlans = cardPlans;
  return geometry;
}
