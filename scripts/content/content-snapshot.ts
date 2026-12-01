import { randomUUID } from "node:crypto";
import {
  link,
  copyFile,
  mkdir,
  lstat,
  readFile,
  readdir,
  readlink,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { buildSnapshot, type BuiltSnapshot } from "./content-publish.ts";
import { committedSource } from "./content-files.ts";
import { formatFigureDiagnosticDeltas } from "./figure-diagnostic-deltas.ts";
import type { Shelf } from "./citations.ts";
import type { Snapshot } from "../../shared/snapshot.ts";
import { measureStage } from "../../shared/stage-timing.ts";
import { withDirectoryLock } from "./directory-lock.ts";

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException).code;

/** Number of snapshots retained in a release root, including current. */
export const keptSnapshots = 5;
/** `<commit>-<build time>`: every build gets its own directory, so `current` always changes path. */
const snapshotName = /^([0-9a-f]{40})-(\d{8}T\d{9}Z)$/;
/** The snapshot directory name of a build of `commit` at `builtAt`. */
const nameOf = (commit: string, builtAt: string) =>
  `${commit}-${builtAt.replace(/[-:.]/g, "")}`;
/** Kept snapshot directories, newest first. */
async function snapshots(releases: string) {
  return (await readdir(releases, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory())
    .map((entry) => snapshotName.exec(entry.name))
    .filter((match) => match !== null)
    .map(([name, commit, built]) => ({ name, commit, built }))
    .sort((a, b) => b.built.localeCompare(a.built));
}

async function previousSnapshot(directory: string) {
  try {
    const snapshot: Snapshot = JSON.parse(
      await readFile(join(directory, "snapshot.json"), "utf8"),
    );
    const assets = new Map<string, string[]>();
    for (const { scope, path, sha256 } of snapshot.assets) {
      const file = join(directory, "files", scope, path);
      const matches = assets.get(sha256);
      if (matches) matches.push(file);
      else assets.set(sha256, [file]);
    }
    return { snapshot, assets };
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

/**
 * Writes a built snapshot to `output`, which must not exist yet: the files
 * go to a sibling directory that is renamed into place once complete.
 */
export async function writeSnapshot(
  output: string,
  { snapshot, files, dispose }: BuiltSnapshot,
) {
  const temporary = join(
    dirname(output),
    `.${basename(output)}.${randomUUID()}`,
  );
  try {
    await mkdir(temporary, { recursive: true });
    await measureStage("publish.assets", async () => {
      for (const [path, bytes] of files) {
        const file = join(temporary, "files", path);
        await mkdir(dirname(file), { recursive: true });
        if (Buffer.isBuffer(bytes)) await writeFile(file, bytes);
        else
          try {
            await link(bytes.file, file);
          } catch (error) {
            if (errorCode(error) !== "EXDEV") throw error;
            await copyFile(bytes.file, file);
          }
      }
    });
    await measureStage("publish.snapshot", async () => {
      await writeFile(
        join(temporary, "snapshot.json"),
        JSON.stringify(snapshot),
      );
      await rename(temporary, output);
    });
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    if (errorCode(error) === "ENOTEMPTY" || errorCode(error) === "EEXIST")
      throw new Error(`${output}: already exists`);
    throw error;
  } finally {
    await dispose();
  }
}

/** Points `<releases>/current` at the snapshot directory `name` in one rename. */
async function switchCurrent(releases: string, name: string) {
  const link = join(releases, `.current.${randomUUID()}`);
  await symlink(name, link);
  try {
    await rename(link, join(releases, "current"));
  } catch (error) {
    await rm(link, { force: true });
    throw error;
  }
}

/** The snapshot directory `current` names, or undefined before the first publication. */
async function currentName(releases: string) {
  try {
    return await readlink(join(releases, "current"));
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

/** Keep the current and previous releases plus the newest remaining snapshots. */
async function prune(releases: string, current: string, previous?: string) {
  const all = await snapshots(releases);
  const protectedNames = new Set(
    all
      .filter(({ name }) => name === current || name === previous)
      .map(({ name }) => name),
  );
  const old = all.filter(({ name }) => !protectedNames.has(name));
  for (const { name } of old.slice(keptSnapshots - protectedNames.size))
    await rm(join(releases, name), { recursive: true, force: true });
}

/**
 * Builds the committed content at `root` into `<releases>/<commit>-<build
 * time>/` and switches `current` to it. The content directory must be clean
 * at HEAD, before and after the build. Returns the current and previous names.
 */
export async function publishSnapshot(
  root: string,
  releases: string,
  { shelf, figureCache }: { shelf?: Shelf; figureCache?: string } = {},
) {
  return withDirectoryLock(releases, "exclusive", async () => {
    const source = await committedSource(root, ["."]);
    const current = await currentName(releases);
    const previous = current
      ? await previousSnapshot(join(releases, current))
      : undefined;
    const built = await buildSnapshot(root, {
      shelf,
      commit: source.commit,
      figureCache,
      assetStage: { root: releases, previousAssets: previous?.assets },
    });
    try {
      await source.verify();
      const name = nameOf(source.commit, built.snapshot.builtAt);
      const changes = previous
        ? formatFigureDiagnosticDeltas(
            previous.snapshot.library,
            built.snapshot.library,
          )
        : undefined;
      await writeSnapshot(join(releases, name), built);
      await switchCurrent(releases, name);
      await prune(releases, name, current);
      if (changes)
        console.log(
          changes.length
            ? [
                "Figure diagnostic changes:",
                ...changes.map((line) => `  ${line}`),
              ].join("\n")
            : "Figure diagnostic changes: none.",
        );
      return { name, previous: current };
    } finally {
      await built.dispose();
    }
  });
}

/**
 * Switches `current` to the exact kept snapshot or the newest snapshot of a
 * commit identified in full or by a unique prefix.
 */
export async function rollbackSnapshot(
  releases: string,
  target: string | undefined,
) {
  const exact = target !== undefined && snapshotName.test(target);
  if (target === undefined || (!exact && !/^[0-9a-f]{4,40}$/.test(target)))
    throw new Error("Expected a commit or snapshot name");
  return withDirectoryLock(releases, "exclusive", async () => {
    const matches = (await snapshots(releases)).filter(({ name, commit }) =>
      exact ? name === target : commit.startsWith(target),
    );
    if (!matches.length) throw new Error(`${target}: no kept snapshot`);
    if (new Set(matches.map(({ commit }) => commit)).size > 1)
      throw new Error(`${target}: matches several commits`);
    const [{ name }] = matches;
    if (!(await lstat(join(releases, name, "snapshot.json"))).isFile())
      throw new Error(`${name}: invalid snapshot.json`);
    await switchCurrent(releases, name);
    return name;
  });
}
