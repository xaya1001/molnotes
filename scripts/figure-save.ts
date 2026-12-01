import { spawn } from "node:child_process";
import {
  link,
  mkdir,
  mkdtemp,
  open,
  readFile,
  rename,
  rm,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { resolve, join, dirname } from "node:path";
import { parse, stringify } from "yaml";
import { compileFigure, figureKey } from "./figure-scene.ts";
import { finishFigureEntry } from "./figure-output.ts";
import {
  libraryEntryFolders,
  readChemicalLibraryEntries,
} from "./content/chemical-library.ts";
import {
  libraryDependencies,
  validateLibrary,
} from "../shared/chemical-library/contract.ts";

export interface EntryChange {
  id: string;
  before: string | null;
  after: string | null;
}

export class FigureSaveRollbackError extends AggregateError {}

type FigureLibrary = Awaited<ReturnType<typeof readChemicalLibraryEntries>>;
type Dependents = Map<string, Set<string>>;

function indexDependencies(
  index: Dependents,
  entry: FigureLibrary["entries"][string],
  add: boolean,
) {
  for (const ref of libraryDependencies(entry)) {
    const dependents = index.get(ref) ?? new Set<string>();
    if (add) dependents.add(entry.id);
    else dependents.delete(entry.id);
    if (dependents.size) index.set(ref, dependents);
    else index.delete(ref);
  }
}

export async function withFigureLibrary<T>(
  root: string,
  run: (
    library: FigureLibrary,
    save: (source: string) => ReturnType<typeof saveSource>,
  ) => Promise<T>,
) {
  await mkdir(root, { recursive: true });
  const directory = await open(root, "r");
  try {
    // The child locks the open directory description shared with this process.
    // Closing our descriptor releases the lock, including on process exit.
    await new Promise<void>((resolve, reject) => {
      const child = spawn("flock", ["3"], {
        stdio: ["ignore", "ignore", "inherit", directory.fd],
      });
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else
          reject(new Error(`Could not lock figure library: ${signal ?? code}`));
      });
    });
    const library = await readChemicalLibraryEntries(root, {
      structuresOnly: true,
      normalize: finishFigureEntry,
    });
    const dependents: Dependents = new Map();
    for (const entry of Object.values(library.entries))
      indexDependencies(dependents, entry, true);
    return await run(library, (source) =>
      saveSource(source, root, library, dependents),
    );
  } finally {
    await directory.close();
  }
}

export function saveFigureSource(source: string, root: string) {
  return withFigureLibrary(root, (_library, save) => save(source));
}

async function saveSource(
  source: string,
  root: string,
  library: FigureLibrary,
  dependents: Dependents,
) {
  const { entries: existing, files } = library;
  const text = await readFile(source, "utf8");
  const saved = Object.values(existing).find(
    (e) =>
      e.sourceFile &&
      resolve(root, e.sourceFile) === resolve(source) &&
      !e.owner,
  );
  const key = saved?.sourceKey ?? figureKey(resolve(source));
  const result = await compileFigure(parse(text), existing, key, {
    validatedLibrary: true,
  });
  const generated = new Set(result.generated);
  const referenced = new Set(
    result.generated.flatMap((id) => libraryDependencies(result.entries[id])),
  );
  // Install referenced entries before the figure that selects them.
  const primary = result.reference.ref;
  const ordered = result.generated
    .filter((id) => id !== primary)
    .concat(primary);
  const updates = ordered.map<{
    id: string;
    path: string;
    after: string | null;
  }>((id) => {
    const entry = result.entries[id];
    const path =
      files[id] ??
      join(root, "library", libraryEntryFolders[entry.kind], id + ".yaml");
    const after = path.endsWith(".json")
      ? JSON.stringify(entry, null, 2) + "\n"
      : stringify(entry, { lineWidth: 0 }).replace(/^[ \t]+$/gm, "");
    return { id, path, after };
  });
  for (const entry of Object.values(existing))
    if (
      entry.kind === "conformation" &&
      entry.owner === result.reference.ref &&
      !generated.has(entry.id) &&
      !referenced.has(entry.id) &&
      ![...(dependents.get(entry.id) ?? [])].some((id) => !generated.has(id))
    ) {
      updates.push({ id: entry.id, path: files[entry.id], after: null });
      delete result.entries[entry.id];
    }

  const writes = [
    ...updates,
    { id: null, path: join(root, result.sourceFile), after: text },
  ];
  const changes: EntryChange[] = [];
  const staging = await mkdtemp(join(root, ".figure-save-"));
  let preserveStaging = false;
  try {
    const pending: {
      path: string;
      backup: string | null;
      replacement: string | null;
    }[] = [];
    for (const { id, path, after } of writes) {
      const before = await readFile(path, "utf8").catch(
        (error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
          return null;
        },
      );
      if (before === after) continue;
      const backup =
        before === null ? null : join(staging, `old-${pending.length}`);
      const replacement =
        after === null ? null : join(staging, `new-${pending.length}`);
      if (backup) await link(path, backup);
      if (after !== null && replacement) {
        await mkdir(dirname(path), { recursive: true });
        await writeFile(replacement, after, {
          mode: backup ? (await stat(backup)).mode : undefined,
        });
      }
      pending.push({ path, backup, replacement });
      if (id !== null) changes.push({ id, before, after });
    }

    const affected = new Set<string>();
    for (const { id, after } of changes)
      if (after !== null)
        for (const dependent of dependents.get(id) ?? [])
          if (!generated.has(dependent)) affected.add(dependent);
    validateLibrary(result.entries, [...affected]);

    const installed: typeof pending = [];
    try {
      for (const update of pending) {
        if (update.replacement) await rename(update.replacement, update.path);
        else await unlink(update.path);
        installed.push(update);
      }
    } catch (error) {
      const failures: unknown[] = [];
      for (const { path, backup } of installed.reverse()) {
        try {
          if (backup) await rename(backup, path);
          else await unlink(path);
        } catch (failure) {
          failures.push(failure);
        }
      }
      if (failures.length) {
        preserveStaging = true;
        throw new FigureSaveRollbackError(
          [error, ...failures],
          `Could not roll back figure save; recovery files are in ${staging}`,
        );
      }
      throw error;
    }
    for (const { id, path, after } of updates) {
      if (existing[id]) indexDependencies(dependents, existing[id], false);
      if (after === null) {
        delete existing[id];
        delete files[id];
      } else {
        existing[id] = result.entries[id];
        files[id] = path;
        indexDependencies(dependents, existing[id], true);
      }
    }
  } finally {
    if (!preserveStaging) await rm(staging, { recursive: true, force: true });
  }
  return { ...result, changes };
}
