import { panelGraph } from "./helpers/figure-graph.ts";
import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import {
  verifyFigureProofs,
  figureProofReferences,
  type ProofOptions,
} from "../scripts/content/figure-proofs.ts";
import {
  figureGroup,
  figurePath,
  geometrySvg,
} from "../src/ui/library/geometry-tree.ts";
import type { FigureGeometry } from "../shared/chemical-library/geometry.ts";
import {
  figureProofCache,
  pruneFigureProofCache,
} from "../scripts/content/figure-proof-cache.ts";
import { withDirectoryLock } from "../scripts/content/directory-lock.ts";
import { assetStage } from "../scripts/content/asset-stage.ts";
import type {
  Library,
  Compound,
  Figure,
} from "../shared/chemical-library/types.ts";

async function fixture(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "figure-proofs-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const compound = (id: string): Compound => ({
    kind: "compound",
    id,
    title: "Example structure",
    smiles: "[CH3:1][OH:2]",
    graph: "CO",
    sources: [{ source: "example", locator: "Structures" }],
    atomIds: ["a1", "a2"],
    layout: { coords: { a1: { x: 0, y: 0 }, a2: { x: 1, y: 0 } } },
  });
  const reaction: Figure = {
    kind: "figure",
    id: "rxn_example",
    title: "Example transformation",
    sources: [{ source: "example", locator: "Reactions" }],
    views: {},
    graph: {
      states: {
        input: { compounds: { structure: { ref: "cmp_a" } } },
        output: { compounds: { structure: { ref: "cmp_b" } } },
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
                compound: "cmp_a",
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
                compound: "cmp_b",
              },
            },
          ],
          drawing: {
            reagents: [],
            conditions: [],
            scene: {
              width: 12,
              height: 8,
              molecules: [
                { id: "input", compound: "cmp_a", at: { x: 2, y: 3 } },
                { id: "output", compound: "cmp_b", at: { x: 10, y: 3 } },
              ],
            },
            arrow: { from: { x: 4, y: 3 }, to: { x: 8, y: 3 }, textWidth: 4 },
          },
        },
      },
    },
  };
  const library: Library = {
    cmp_a: compound("cmp_a"),
    cmp_b: compound("cmp_b"),
    cmp_other: compound("cmp_other"),
    rxn_example: reaction,
  };
  const calls: { ref: string; width: number }[] = [],
    blocked = new Set<string>();
  let starts = 0,
    diagnosed = 0;
  const geometry = (ref: string): FigureGeometry => {
    const root = figureGroup([]);
    root.attributes["data-figure"] = ref;
    root.attributes["data-input"] = JSON.stringify({
      entry: library[ref],
      compounds: ref === "rxn_example" ? [library.cmp_a, library.cmp_b] : [],
    });
    root.children.push(figurePath("M0 0L32 0"));
    return {
      format: 1,
      width: 100,
      height: 100,
      minimumScale: 1,
      atomPoints: {},
      root,
    };
  };
  const options: ProofOptions = {
    directory,
    renderer: "renderer-one",
    diagnostics: "diagnostics-one",
    templates: {},
    async createRunner() {
      starts++;
      return {
        async prepare(reference) {
          calls.push({ ref: reference.ref, width: 1366 });
          const value = geometry(reference.ref);
          return { kind: "chemical", geometry: value, svg: geometrySvg(value) };
        },
        async diagnose(value) {
          diagnosed++;
          const ref = value.root.attributes["data-figure"];
          return blocked.has(ref)
            ? [
                {
                  code: "BOND_TOO_SMALL",
                  severity: "error",
                  object: ref,
                  elements: ["a1", "a2"],
                  message: "Restore bond geometry",
                },
              ]
            : [];
        },
        async close() {},
      };
    },
  };
  const run = () => verifyFigureProofs(library, [], options);
  return {
    directory,
    library,
    calls,
    blocked,
    options,
    run,
    starts: () => starts,
    diagnosed: () => diagnosed,
    geometry,
  };
}

test("cache pruning preserves recent keys and shared data and refuses an active build", async (t) => {
  const { directory, geometry } = await fixture(t);
  const cache = figureProofCache(directory);
  const oldKey = "1".repeat(64);
  const currentKey = "2".repeat(64);
  const staleKey = "3".repeat(64);
  const inputs = join(directory, "inputs");
  const proofs = join(directory, "proofs");
  const data = join(directory, "data");
  const prepared = {
    kind: "chemical",
    geometry: geometry("cmp_a"),
    svg: "<svg/>",
  } as const;
  await cache.savePreparation(oldKey, prepared);
  await cache.savePreparation(currentKey, prepared);
  await cache.savePreparation(staleKey, {
    ...prepared,
    svg: "<svg>stale</svg>",
  });
  await cache.saveProof(oldKey, []);
  await cache.saveProof(currentKey, []);
  for (const [folder, key] of [
    [inputs, staleKey],
    [proofs, oldKey],
  ]) {
    await utimes(join(folder, key + ".json"), 1, 1);
  }
  // A hit keeps a key recent, even if its data was prepared a long time ago.
  await utimes(join(inputs, currentKey + ".json"), 2, 2);
  await utimes(join(inputs, oldKey + ".json"), 3, 3);
  assert.ok(await cache.preparation(currentKey));
  await mkdir(join(directory, "thumbnails"));
  await writeFile(join(directory, "thumbnails", oldKey + ".json"), "{}");
  await writeFile(join(directory, oldKey + ".json"), "{}");
  await writeFile(join(directory, oldKey + ".png"), "stale");
  await writeFile(join(data, oldKey + ".png"), "stale");
  await writeFile(join(directory, "keep.txt"), "unmanaged");

  await withDirectoryLock(directory, "shared", async () => {
    await assert.rejects(
      pruneFigureProofCache(directory, 1),
      /cache is in use/,
    );
    assert.ok(await cache.preparation(oldKey));
    await utimes(join(inputs, oldKey + ".json"), 3, 3);
  });
  assert.deepEqual(await pruneFigureProofCache(directory, 1), {
    inputs: 2,
    proofs: 1,
    data: 2,
    legacy: 3,
  });
  assert.equal((await readdir(data)).length, 2);
  assert.ok(await cache.preparation(currentKey));
  assert.deepEqual(await cache.proof(currentKey), []);
  assert.equal(await cache.preparation(oldKey), undefined);
  assert.equal(await cache.proof(oldKey), undefined);
  assert.ok((await readdir(directory)).includes("keep.txt"));
});

test("unchanged proofs reuse cached renders without starting a renderer", async (t) => {
  const f = await fixture(t);
  const first = await f.run();
  assert.equal(f.calls.length, 4);
  f.calls.length = 0;
  const starts = f.starts();
  const stage = await assetStage({ root: f.directory });
  t.after(() => stage.dispose());
  f.options.stage = stage;
  const cached = await f.run();
  assert.deepEqual(cached.renders, first.renders);
  const assets = await Promise.all(
    cached.assets.map(async (asset) => {
      assert.ok(!Buffer.isBuffer(asset.bytes));
      return { ...asset, bytes: await readFile(asset.bytes.file) };
    }),
  );
  assert.deepEqual(assets, first.assets);
  assert.equal(f.calls.length, 0);
  assert.equal(f.starts(), starts);
});
test("a changed compound invalidates its dependent figure and preserves unrelated proofs", async (t) => {
  const f = await fixture(t);
  await f.run();
  f.calls.length = 0;
  (f.library.cmp_a as Compound).layout.coords.a2.x = 1.25;
  await f.run();
  assert.deepEqual(f.calls.map((r) => r.ref).sort(), ["cmp_a", "rxn_example"]);
});
test("a renderer change recomputes geometry and reuses unchanged proofs", async (t) => {
  const f = await fixture(t);
  await f.run();
  f.calls.length = 0;
  await f.run();
  assert.equal(f.calls.length, 0);
  const diagnosed = f.diagnosed();
  f.options.renderer = "renderer-two";
  await f.run();
  assert.equal(f.calls.length, 4);
  assert.equal(f.diagnosed(), diagnosed);
});
test("corrupt preparation records and same-size SVG damage are rendered again", async (t) => {
  const f = await fixture(t);
  const first = await f.run();
  f.calls.length = 0;
  const record = (await readdir(join(f.directory, "inputs"))).find((p) =>
    p.endsWith(".json"),
  )!;
  await writeFile(join(f.directory, "inputs", record), "{");
  await f.run();
  assert.equal(f.calls.length, 1);
  const svg = first.assets[0];
  await writeFile(
    join(f.directory, "data", svg.sha256 + ".svg"),
    Buffer.alloc(svg.size),
  );
  const repaired = await f.run();
  assert.equal(repaired.stats.prepared, 1);
  assert.deepEqual(repaired.assets, first.assets);
});
test("publication preserves diagnostics and renders the current figure", async (t) => {
  const f = await fixture(t);
  await f.run();
  f.calls.length = 0;
  (f.library.cmp_a as Compound).layout.coords.a2 = { x: 0, y: 0 };
  f.blocked.add("cmp_a");
  const result = await f.run();
  assert.equal(
    Object.values(result.renders).find((r) => r.diagnostics.length)!
      .diagnostics[0].code,
    "BOND_TOO_SMALL",
  );
  assert.ok(Object.values(result.renders)[0].asset.endsWith(".svg"));
  const diagnosed = f.diagnosed();
  const cached = await f.run();
  assert.deepEqual(cached.renders, result.renders);
  assert.equal(f.diagnosed(), diagnosed);
  assert.ok(f.calls.some((r) => r.ref === "cmp_a"));
});

test("proofs deduplicate captions while preserving local numbers and focus", async (t) => {
  const f = await fixture(t);
  const result = await verifyFigureProofs(
    f.library,
    [
      { ref: "cmp_a", caption: "First" },
      { ref: "cmp_a", caption: "Second" },
      { ref: "cmp_a", numbers: { compound: "1" } },
      { ref: "cmp_a", numbers: { compound: "2" } },
      {
        ref: "cmp_a",
        focus: { primary: { atoms: [{ molecule: "compound", atom: "a1" }] } },
      },
    ],
    f.options,
  );
  assert.equal(result.stats.total, 7);
  assert.equal(result.assets.length, 4);
  assert.deepEqual(
    result.assets.map((asset) => `/library/${asset.path}`),
    [...new Set(Object.values(result.renders).map((render) => render.asset))],
  );
  assert.equal(f.calls.filter((r) => r.ref === "cmp_a").length, 4);
  assert.ok(f.calls.every((r) => r.width === 1366));
  f.calls.length = 0;
  await verifyFigureProofs(
    f.library,
    [{ ref: "cmp_a", caption: "Changed" }],
    f.options,
  );
  assert.equal(f.calls.length, 0);
});

test("all failures are reported after successful proofs have been cached", async (t) => {
  const f = await fixture(t);
  const create = f.options.createRunner;
  f.options.createRunner = async () => {
    const runner = await create();
    const prepare = runner.prepare;
    runner.prepare = async (reference, slot) => {
      if (["cmp_a", "cmp_b"].includes(reference.ref))
        throw new Error("Cannot render structure");
      return prepare(reference, slot);
    };
    return runner;
  };
  await assert.rejects(f.run(), (error: Error) => {
    assert.match(error.message, /cmp_a.*Cannot render structure/);
    assert.match(error.message, /cmp_b.*Cannot render structure/);
    return true;
  });
  assert.equal(f.calls.length, 2);
  f.calls.length = 0;
  f.options.createRunner = create;
  const result = await f.run();
  assert.equal(result.stats.proofHits, 2);
  assert.equal(result.stats.diagnosed, 2);
  assert.equal(result.stats.prepared, 2);
});

test("two worker slots prepare concurrently and commit renders in reference order", async (t) => {
  const f = await fixture(t);
  let active = 0,
    maximum = 0;
  const slots = new Set<number>();
  f.options.createRunner = async () => ({
    async prepare(reference, slot) {
      assert.ok(!slots.has(slot));
      slots.add(slot);
      maximum = Math.max(maximum, ++active);
      await new Promise((resolve) => setTimeout(resolve, slot === 0 ? 10 : 1));
      active--;
      const geometry = f.geometry(reference.ref);
      return { kind: "chemical", geometry, svg: geometrySvg(geometry) };
    },
    async diagnose(_geometry, slot) {
      slots.delete(slot);
      return [];
    },
    async close() {
      assert.equal(active, 0);
    },
  });
  const result = await f.run();
  assert.equal(maximum, 2);
  assert.deepEqual(
    Object.keys(result.renders),
    Object.keys(f.library).map((id) => JSON.stringify({ ref: id })),
  );
});

test("diagnostic code changes reuse geometry and recompute proofs", async (t) => {
  const f = await fixture(t);
  const first = await f.run();
  f.calls.length = 0;
  f.options.diagnostics = "diagnostics-two";
  const result = await f.run();
  assert.equal(f.calls.length, 0);
  assert.equal(result.stats.diagnosed, 4);
  assert.deepEqual(result.renders, first.renders);
  assert.equal(Object.keys(result.renders).length, 4);
  assert.ok(
    result.assets
      .filter((asset) => asset.content_type === "image/svg+xml")
      .every((asset) => asset.size > 0),
  );
});

test("mechanism overview and pinned views retain local numbering and focus", async (t) => {
  const f = await fixture(t);
  f.library.mec_example = {
    kind: "figure",
    id: "mec_example",
    title: "Example mechanism",
    sources: f.library.cmp_a.sources,
    ...panelGraph(
      ["first", "second"].map((id) => ({
        id,
        title: id,
        scene: {
          width: 8,
          height: 6,
          molecules: [{ id: "input", compound: "cmp_a", at: { x: 4, y: 3 } }],
        },
      })),
    ),
  };
  const local = {
    ref: "mec_example",
    numbers: { "first/input": "7" },
    focus: { primary: { atoms: [{ molecule: "first/input", atom: "a1" }] } },
  };
  const views = figureProofReferences(f.library, [local]);
  assert.deepEqual(
    views.filter((view) => view.ref === local.ref && view.numbers),
    [local],
  );
  const selection = {
    ref: local.ref,
    frame: "second",
    numbers: { input: "7" },
    focus: { primary: { atoms: [{ molecule: "input", atom: "a1" }] } },
  };
  const pinned = figureProofReferences(f.library, [selection]);
  assert.deepEqual(
    pinned.filter((view) => view.ref === local.ref && view.numbers),
    [selection],
  );
});

test("template changes rebuild only the views that consume that template", async (t) => {
  const f = await fixture(t);
  f.library.cnf_first = {
    kind: "conformation",
    id: "cnf_first",
    title: "First template",
    sources: [],
    template: "chair",
  };
  f.library.cnf_second = {
    ...f.library.cnf_first,
    id: "cnf_second",
    template: "boat",
  };
  const options: ProofOptions = {
    ...f.options,
    templates: { chair: "chair-one", boat: "boat-one" },
  };
  const run = () => verifyFigureProofs(f.library, [], options);
  await run();
  f.calls.length = 0;
  options.templates.chair = "chair-two";
  await run();
  assert.deepEqual(
    f.calls.map((call) => call.ref),
    ["cnf_first"],
  );
  f.calls.length = 0;
  options.templates["unused"] = "new-template";
  const cached = await run();
  assert.equal(f.calls.length, 0);
  assert.equal(cached.stats.inputHits, 6);
});
