import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { readFile, stat, utimes } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import type { LibrarySnapshot } from "../../shared/chemical-library/types.ts";
import type { UnitAsset } from "./content-files.ts";
import { withDirectoryLock } from "./directory-lock.ts";

const repo = resolve(import.meta.dirname, "../..");

/** This checkout's build; a clean checkout reuses it across runs. */
async function build(builds: string, fd: number) {
  const head = execFileSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: repo,
    encoding: "utf8",
  }).trim();
  const dirty = execFileSync(
    "git",
    [
      "status",
      "--porcelain",
      "src",
      "shared",
      "preview",
      "public",
      "vite.config.ts",
    ],
    {
      cwd: repo,
      encoding: "utf8",
    },
  ).trim();
  const out = join(builds, dirty ? `${head}-dirty` : head);
  const ready = await stat(join(out, "preview/index.html")).then(
    () => true,
    () => false,
  );
  if (!ready || dirty)
    execFileSync(
      join(repo, "node_modules/.bin/vite"),
      [
        "build",
        "--mode",
        "content-preview",
        "--configLoader",
        "runner",
        "--outDir",
        out,
        "--emptyOutDir",
        "--logLevel",
        "warn",
      ],
      { cwd: repo, stdio: ["inherit", "inherit", "inherit", fd] },
    );
  const now = new Date();
  await utimes(out, now, now);
  return out;
}

const types: Record<string, string> = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};
function serve(root: string, snapshot: LibrarySnapshot, assets: UnitAsset[]) {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url!, "http://local").pathname;
    if (path === "/api/library") {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(snapshot));
      return;
    }
    const asset = assets.find(
      (asset) => `/${asset.scope}/${asset.path}` === path,
    );
    const file = path === "/preview/" ? "preview/index.html" : path;
    const bytes = asset?.bytes ?? { file: join(root, file) };
    try {
      const body = Buffer.isBuffer(bytes) ? bytes : await readFile(bytes.file);
      response.writeHead(200, {
        "content-type":
          asset?.content_type ??
          types[extname(file)] ??
          "application/octet-stream",
      });
      response.end(body);
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise<Server>((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => done(server));
  });
}

/** Serves the same isolated build for the authoring CLI and its browser tests. */
export async function withPreviewServer(
  builds: string,
  snapshot: LibrarySnapshot,
  assets: UnitAsset[],
  visit: (url: string) => Promise<void>,
) {
  return withDirectoryLock(builds, "exclusive", async (fd) => {
    const server = await serve(await build(builds, fd), snapshot, assets);
    try {
      const address = server.address();
      if (!address || typeof address === "string")
        throw new Error("Preview has no TCP address");
      await visit(`http://127.0.0.1:${address.port}/preview/`);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
}
