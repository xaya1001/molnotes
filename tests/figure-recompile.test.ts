import test from "node:test";
import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { parse, stringify } from "yaml";
import { readChemicalLibrary } from "../scripts/content/chemical-library.ts";
import { prepareLibraryFigure } from "../scripts/figure-preparation.ts";
import { loadFigureStyle } from "../scripts/figure-route.ts";
import { saveFigureSource, withFigureLibrary } from "../scripts/figure-save.ts";
import { compileFigure } from "../scripts/figure-scene.ts";
import { figureEntry, drawingPanels } from "./helpers/figure-graph.ts";

const run = promisify(execFile);
const command = new URL("../scripts/figure-recompile.ts", import.meta.url)
  .pathname;
const fixture = (name: string) =>
  readFile(new URL(`./fixtures/figures/${name}.yaml`, import.meta.url), "utf8");
const recompile = (root: string, ...sources: string[]) =>
  run(process.execPath, [command, "--library", root, ...sources]);
const scheme = (compounds: Record<string, unknown>) =>
  stringify({ kind: "scheme", states: { start: { compounds } }, arrows: {} });

test("a failed commit restores the saved figure on disk and in the batch", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "figure-save-rollback-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "figure.yaml");
  await writeFile(source, scheme({ a: "CCO" }));
  const first = await saveFigureSource(source, root);
  const savedSource = join(root, first.sourceFile);
  const savedInput = await readFile(savedSource, "utf8");
  await writeFile(source, scheme({ a: "CCCC#N" }));

  await withFigureLibrary(root, async (library, save) => {
    const path = library.files[first.reference.ref];
    const previous = await readFile(path, "utf8");
    const baseline = structuredClone(library);
    const sources = join(root, "library/sources");
    await chmod(sources, 0o555);
    try {
      await assert.rejects(save(source), { code: "EACCES" });
    } finally {
      await chmod(sources, 0o755);
    }
    assert.equal(await readFile(path, "utf8"), previous);
    assert.equal(await readFile(savedSource, "utf8"), savedInput);
    assert.deepEqual(library, baseline);
    assert.deepEqual(
      (await readChemicalLibrary(root)).entries,
      baseline.entries,
    );
    await save(source);
    assert.notEqual(await readFile(path, "utf8"), previous);
  });
  await readChemicalLibrary(root);
});

test("concurrent commands retain both variants of a shared compound", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "figure-save-concurrent-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const sources = await Promise.all(
    [20, 70].map(async (rot) => {
      const source = join(root, `angle-${rot}.yaml`);
      await writeFile(
        source,
        scheme({ a: { smiles: "CCCO", rot, abbreviate: false } }),
      );
      return source;
    }),
  );
  await Promise.all(sources.map((source) => recompile(root, source)));
  const { entries } = await readChemicalLibrary(root);
  const figures = Object.values(entries).filter(
    (entry) => entry.kind === "figure",
  );
  assert.equal(figures.length, 2);
  const [a, b] = figures.map(
    (figure) => figure.graph.states.start.compounds!.a,
  );
  assert.equal(a.ref, b.ref);
  assert.ok(a.variant && b.variant);
  assert.notEqual(a.variant, b.variant);
});

test("an owned chair is removed once no figure references it", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "figure-save-chair-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "owner.yaml");
  await writeFile(source, scheme({ a: { template: "chair" }, b: "CCO" }));
  const first = await saveFigureSource(source, root);
  const chair = Object.values(first.entries).find(
    (entry) => entry.owner === first.reference.ref,
  )!;
  const other = join(root, "other.yaml");
  await writeFile(other, scheme({ a: { ref: chair.id } }));
  const second = await saveFigureSource(other, root);
  const savedOwner = join(root, first.sourceFile);
  await writeFile(savedOwner, scheme({ b: "CCO" }));
  assert.ok((await saveFigureSource(savedOwner, root)).entries[chair.id]);
  const savedOther = join(root, second.sourceFile);
  await writeFile(savedOther, scheme({ a: "CCO" }));
  await saveFigureSource(savedOther, root);
  const result = await saveFigureSource(savedOwner, root);
  assert.ok(
    result.changes.some(({ id, after }) => id === chair.id && after === null),
  );
  assert.equal((await readChemicalLibrary(root)).entries[chair.id], undefined);
});

test("structural commands skip image bytes while full library reads check them", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "figure-save-images-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const images = join(root, "library/images");
  await mkdir(images, { recursive: true });
  const hash = "a".repeat(64);
  const id = "img_" + hash;
  await writeFile(
    join(images, id + ".json"),
    JSON.stringify({
      kind: "image",
      id,
      title: "Image",
      sources: [{ source: "fixture", locator: "image" }],
      asset: hash + ".png",
      mime: "image/png",
      purpose: "fixture",
      rights: "fixture",
      alt: "Image fixture",
      width: 1,
      height: 1,
    }),
  );
  const source = join(root, "figure.yaml");
  await writeFile(source, scheme({ a: "CCO" }));
  await recompile(root, source);
  await run(process.execPath, [
    new URL("../scripts/figure-lint.ts", import.meta.url).pathname,
    "--library",
    root,
  ]);
  await assert.rejects(readChemicalLibrary(root), { code: "ENOENT" });
});

test("recompiling a graph retains its identities and prepared views", async (t) => {
  const style = await loadFigureStyle();
  const root = await mkdtemp(join(tmpdir(), "figure-scheme-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "figure.yaml");
  const text = await fixture("products");
  await writeFile(source, text);
  const first = await saveFigureSource(source, root);
  const figure = figureEntry(first.entries[first.reference.ref]);
  assert.ok(first.changes.length);
  const compiled = await compileFigure(
    parse(text),
    first.entries,
    figure.sourceKey,
  );
  assert.deepEqual(compiled.reference, first.reference);
  assert.deepEqual(compiled.entries, first.entries);
  const savedEntries = (await readChemicalLibrary(root)).entries;
  for (const ref of [
    first.reference,
    ...Object.keys(figure.views).map((frame) => ({
      ...first.reference,
      frame,
    })),
  ])
    assert.deepEqual(
      await prepareLibraryFigure(compiled.entries, ref, style),
      await prepareLibraryFigure(savedEntries, ref, style),
    );
  const saved = join(root, first.sourceFile);
  const next = await saveFigureSource(saved, root);
  assert.deepEqual(next.changes, []);
  assert.equal(await readFile(saved, "utf8"), text);
});

test("whole-library recompilation refreshes saved geometry and continues after a broken source", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "figure-recompile-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const files = [];
  for (const name of ["linear", "mechanism", "comparison"]) {
    const source = join(root, name + ".yaml");
    const text = await fixture(name);
    await writeFile(source, text);
    const saved = await saveFigureSource(source, root);
    files.push({
      id: saved.reference.ref,
      source: join(root, saved.sourceFile),
      text,
    });
  }
  const library = await readChemicalLibrary(root);
  const baseline = structuredClone(library.entries);
  const [route, broken, comparison] = files;
  const page = join(root, "page.json");
  const pageReference = JSON.stringify({ type: "figure-ref", ref: route.id });
  await writeFile(page, pageReference);
  const jsonPath = library.files[comparison.id].replace(/\.yaml$/, ".json");
  await rename(library.files[comparison.id], jsonPath);
  const staleComparison = figureEntry(structuredClone(baseline[comparison.id]));
  drawingPanels(staleComparison)[0].scene.width += 10;
  await writeFile(jsonPath, JSON.stringify(staleComparison, null, 2) + "\n");
  const staleBroken = figureEntry(structuredClone(baseline[broken.id]));
  drawingPanels(staleBroken)[0].scene.width += 10;
  await writeFile(
    library.files[broken.id],
    stringify(staleBroken, { lineWidth: 0 }),
  );
  await writeFile(
    broken.source,
    stringify({
      kind: "scheme",
      states: { broken: { compounds: { structure: "[invalid" } } },
      arrows: {},
    }),
  );

  await assert.rejects(recompile(root));
  const refreshed = await readChemicalLibrary(root);
  assert.deepEqual(refreshed.entries[route.id], baseline[route.id]);
  assert.deepEqual(refreshed.entries[comparison.id], baseline[comparison.id]);
  assert.equal(refreshed.files[comparison.id], jsonPath);
  assert.equal(await readFile(page, "utf8"), pageReference);
  assert.deepEqual(refreshed.entries[broken.id], staleBroken);

  await writeFile(broken.source, broken.text);
  assert.equal(
    (await saveFigureSource(broken.source, root)).reference.ref,
    broken.id,
  );
  const unchanged = await recompile(root);
  assert.match(
    unchanged.stdout,
    /3 sources, 0 added, 0 modified, 0 deleted, 0 failed/,
  );
});

test("selected compilation updates the containing figure when an arrow is removed", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "figure-recompile-selected-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "route.yaml");
  const input = parse(await fixture("linear"));
  await writeFile(source, stringify(input));
  const saved = await saveFigureSource(source, root);
  const figure = figureEntry(saved.entries[saved.reference.ref]);
  const [retained, removed] = Object.keys(input.arrows);
  delete input.arrows[removed];
  const selected = join(root, saved.sourceFile);
  await writeFile(selected, stringify(input));
  const additional = join(root, "additional.yaml");
  await writeFile(
    additional,
    "kind: conformation\ntemplate: chair\nsubs: {1a: H}\n",
  );
  const result = await recompile(root, selected, additional, selected);
  assert.match(
    result.stdout,
    /2 sources, 1 added, \d+ modified, 0 deleted, 0 failed/,
  );
  const current = await readChemicalLibrary(root);
  assert.ok(figureEntry(current.entries[figure.id]).graph.arrows[retained]);
  assert.equal(
    figureEntry(current.entries[figure.id]).graph.arrows[removed],
    undefined,
  );
  assert.ok(
    Object.values(current.entries).some(
      (entry) => entry.kind === "conformation",
    ),
  );
});
