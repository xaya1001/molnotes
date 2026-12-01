import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtemp,
  mkdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test, { type TestContext } from "node:test";
import { assetResource, assetStage } from "../scripts/content/asset-stage.ts";
import { sha256 } from "../shared/assets.ts";

async function temporary(t: TestContext) {
  const previous = process.env.TMPDIR;
  const root = await mkdtemp(join(tmpdir(), "asset-stage-test-"));
  process.env.TMPDIR = root;
  t.after(async () => {
    if (previous === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = previous;
    await rm(root, { recursive: true, force: true });
  });
  return root;
}

test("disposing a stage removes its directory", async (t) => {
  await temporary(t);
  const stage = await assetStage();
  const bytes = Buffer.from("test asset");
  const { sha256 } = await assetResource(bytes, stage);
  const { file } = (await stage.get(sha256))!;
  assert.deepEqual(await readFile(file), bytes);
  await stage.dispose();
  await assert.rejects(stat(dirname(file)), { code: "ENOENT" });
});

test("the stage pins an unchanged asset and writes bytes when its old file is unavailable", async (t) => {
  const root = await temporary(t);
  const reused = Buffer.from("unchanged");
  const fresh = Buffer.from("changed");
  const oldFile = join(root, "old");
  const missing = join(root, "missing");
  await writeFile(oldFile, reused);
  const stage = await assetStage({
    previousAssets: new Map([
      [sha256(reused), [missing, oldFile]],
      [sha256(fresh), [missing]],
    ]),
  });
  t.after(stage.dispose);
  const reusedFile = await stage.save(reused, sha256(reused));
  assert.equal((await stat(reusedFile.file)).ino, (await stat(oldFile)).ino);
  await rm(oldFile);
  assert.deepEqual(await readFile(reusedFile.file), reused);
  const freshFile = await stage.save(fresh, sha256(fresh));
  assert.deepEqual(await readFile(freshFile.file), fresh);
});

test("a new stage reaps a killed build after an hour of inactivity", async (t) => {
  const root = await temporary(t);
  const legacy = join(root, "molnotes-assets-legacy");
  await mkdir(legacy);
  const moduleUrl = import.meta.resolve("../scripts/content/asset-stage.ts");
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { writeSync } from "node:fs";
       import { dirname } from "node:path";
       import { assetStage, assetResource } from ${JSON.stringify(moduleUrl)};
       const stage = await assetStage();
       const { bytes } = await assetResource(Buffer.from("orphaned asset"), stage);
       writeSync(1, dirname(bytes.file));
       process.kill(process.pid, "SIGKILL");`,
    ],
    { encoding: "utf8" },
  );
  assert.equal(child.signal, "SIGKILL", child.stderr);
  const orphan = child.stdout;
  assert.equal(dirname(orphan), root);

  await (await assetStage()).dispose();
  assert.ok((await stat(orphan)).isDirectory());

  const later = Date.now() + 60 * 60 * 1000 + 1000;
  t.mock.method(Date, "now", () => later);
  await (await assetStage()).dispose();
  await assert.rejects(stat(orphan), { code: "ENOENT" });
  assert.ok((await stat(legacy)).isDirectory());
});

test("a new stage preserves an older stage owned by a live build", async (t) => {
  await temporary(t);
  const active = await assetStage();
  const bytes = Buffer.from("active asset");
  const { sha256 } = await assetResource(bytes, active);
  const { file } = (await active.get(sha256))!;

  const later = Date.now() + 60 * 60 * 1000 + 1000;
  t.mock.method(Date, "now", () => later);
  await (await assetStage()).dispose();
  assert.deepEqual(await readFile(file), bytes);
  await active.dispose();
});
