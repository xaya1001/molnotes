import { lstat, readdir, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { sha256 } from "../../shared/assets.ts";
import { withDirectoryLock } from "./directory-lock.ts";

export function previewCacheRoot() {
  return join(
    process.env.XDG_CACHE_HOME ||
      process.env.TMPDIR ||
      join(homedir(), ".cache"),
    "molnotes",
  );
}

export function previewOutput(cache: string, units: string[]) {
  if (process.env.MOLNOTES_PREVIEW_DIR) return process.env.MOLNOTES_PREVIEW_DIR;
  const selection = units.map((unit) => encodeURIComponent(unit)).join("+");
  // Keep every selection in a separate leaf, including a note and its notebook.
  const name = selection.length < 240 ? selection : sha256(selection);
  return join(cache, "preview", name);
}

/** Keep the three most recently used clean revision builds. */
export function prunePreviewBuilds(directory: string) {
  return withDirectoryLock(directory, "idle", async () => {
    const revisions: { path: string; used: number }[] = [];
    const obsolete: string[] = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      if (
        !entry.isDirectory() ||
        !/^[a-f0-9]{4,64}(?:-dirty)?$/.test(entry.name)
      )
        continue;
      const path = join(directory, entry.name);
      if (entry.name.endsWith("-dirty")) obsolete.push(path);
      else revisions.push({ path, used: (await lstat(path)).mtimeMs });
    }
    revisions.sort((a, b) => b.used - a.used || a.path.localeCompare(b.path));
    obsolete.push(...revisions.slice(3).map(({ path }) => path));
    for (const path of obsolete) await rm(path, { recursive: true });
    return obsolete.length;
  });
}
