import {
  link,
  lstat,
  mkdtemp,
  readdir,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sha256 } from "../../shared/assets.ts";

export interface AssetFile {
  file: string;
}
export type AssetBytes = Buffer | AssetFile;

const quietPeriodMs = 60 * 60 * 1000;
const stageSuffix = /^([1-9]\d*)-(\d+)-[A-Za-z0-9]{6}$/;

async function reapOrphanedStages(root: string, prefix: string) {
  const cutoff = Date.now() - quietPeriodMs;
  const uid = process.getuid?.();
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !entry.name.startsWith(prefix)) continue;
    const match = stageSuffix.exec(entry.name.slice(prefix.length));
    if (!match || Number(match[2]) > cutoff) continue;
    const pid = Number(match[1]);
    if (pid > 0x7fffffff) continue;

    const directory = join(root, entry.name);
    const info = await lstat(directory).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
      },
    );
    if (
      !info?.isDirectory() ||
      (uid !== undefined && info.uid !== uid) ||
      info.mtimeMs > cutoff
    )
      continue;

    try {
      process.kill(pid, 0);
      continue;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "EPERM") continue;
      if (code !== "ESRCH") throw error;
    }
    await rm(directory, { recursive: true, force: true });
  }
}

export interface AssetStageOptions {
  root?: string;
  previousAssets?: ReadonlyMap<string, string[]>;
}

/** Frozen, deduplicated bytes owned by one build. */
export async function assetStage({
  root = tmpdir(),
  previousAssets,
}: AssetStageOptions = {}) {
  // Linux processes can share a temporary root across PID namespaces.
  const namespace =
    process.platform === "linux"
      ? (await stat("/proc/self/ns/pid")).ino
      : "local";
  const prefix = `molnotes-assets-${namespace}-`;
  await reapOrphanedStages(root, prefix);
  // The directory name preserves ownership across interrupted removal.
  const directory = await mkdtemp(
    join(root, `${prefix}${process.pid}-${Date.now()}-`),
  );
  const files = new Map<string, Promise<AssetFile>>();
  const save = async (bytes: Buffer, hash: string) => {
    const file = join(directory, hash);
    for (const source of previousAssets?.get(hash) ?? []) {
      try {
        const info = await lstat(source);
        if (!info.isFile() || info.size !== bytes.length) continue;
        await link(source, file);
        return { file };
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "ENOENT" && code !== "ENOTDIR" && code !== "EXDEV")
          throw error;
      }
    }
    await writeFile(file, bytes);
    return { file };
  };
  return {
    save(bytes: Buffer, hash: string) {
      if (!files.has(hash)) files.set(hash, save(bytes, hash));
      return files.get(hash)!;
    },
    get: (hash: string) => files.get(hash),
    dispose: () => rm(directory, { recursive: true, force: true }),
  };
}
export type AssetStage = Awaited<ReturnType<typeof assetStage>>;

export async function assetResource(bytes: Buffer, stage?: AssetStage) {
  const hash = sha256(bytes);
  return {
    sha256: hash,
    size: bytes.length,
    bytes: stage ? await stage.save(bytes, hash) : bytes,
  };
}
