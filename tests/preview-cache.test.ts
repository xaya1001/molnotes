import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, rm, symlink, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { withDirectoryLock } from "../scripts/content/directory-lock.ts";
import {
  previewOutput,
  prunePreviewBuilds,
} from "../scripts/content/preview-cache.ts";

test("preview output distinguishes the full note and unit selection", (t) => {
  const override = process.env.MOLNOTES_PREVIEW_DIR;
  delete process.env.MOLNOTES_PREVIEW_DIR;
  t.after(() => {
    if (override === undefined) delete process.env.MOLNOTES_PREVIEW_DIR;
    else process.env.MOLNOTES_PREVIEW_DIR = override;
  });
  const cache = "/cache";
  const units = [
    "notes/first/intro",
    "notes/second/intro",
    "notes/first",
    "sites/first",
  ];
  const paths = [
    ...units.map((unit) => previewOutput(cache, [unit])),
    previewOutput(cache, units),
  ];
  assert.equal(new Set(paths).size, paths.length);
  for (const path of paths) assert.equal(dirname(path), join(cache, "preview"));
  process.env.MOLNOTES_PREVIEW_DIR = "my/output";
  assert.equal(previewOutput(cache, units), "my/output");
});

test("preview pruning leaves active builds and retains the three latest clean revisions", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "preview-cache-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const revisions = [
    "aaaaaaa",
    "bbbbbbb",
    "ccccccc",
    "ddddddd",
    "eeeeeee-dirty",
  ];
  for (const [index, name] of revisions.entries()) {
    const directory = join(root, name);
    await mkdir(directory);
    await utimes(directory, index + 1, index + 1);
  }
  await mkdir(join(root, "unmanaged"));
  await symlink(join(root, "unmanaged"), join(root, "fffffff"));
  await withDirectoryLock(root, "exclusive", async () => {
    await assert.rejects(prunePreviewBuilds(root), /cache is in use/);
    assert.equal((await readdir(root)).length, 7);
  });
  assert.equal(await prunePreviewBuilds(root), 2);
  assert.deepEqual((await readdir(root)).sort(), [
    ...revisions.slice(1, 4),
    "fffffff",
    "unmanaged",
  ]);
});
