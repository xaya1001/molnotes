import { spawn } from "node:child_process";
import { mkdir, open } from "node:fs/promises";

/** Hold a flock on the directory descriptor for the duration of the operation. */
export async function withDirectoryLock<T>(
  path: string,
  mode: "shared" | "exclusive" | "idle",
  run: (fd: number) => Promise<T>,
) {
  await mkdir(path, { recursive: true });
  const directory = await open(path, "r");
  try {
    await new Promise<void>((resolve, reject) => {
      const args =
        mode === "shared" ? ["-s"] : mode === "idle" ? ["-n", "-E", "75"] : [];
      // The child and parent share the open file description. Closing the
      // parent's descriptor releases the lock, including on process exit.
      const child = spawn("flock", [...args, "3"], {
        stdio: ["ignore", "ignore", "inherit", directory.fd],
      });
      child.once("error", reject);
      child.once("exit", (code, signal) => {
        if (code === 0) resolve();
        else if (code === 75) reject(new Error(`${path}: cache is in use`));
        else reject(new Error(`${path}: could not lock (${signal ?? code})`));
      });
    });
    return await run(directory.fd);
  } finally {
    await directory.close();
  }
}
