import { createServer, type Server } from "node:http";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { publishSnapshot } from "./content-snapshot.ts";
import { buildSnapshot } from "../../scripts/content/content-publish.ts";
import { writeSnapshot } from "../../scripts/content/content-snapshot.ts";
import { openRecords } from "../../server/web/records.ts";
import { createWebServer } from "../../server/web/web.ts";
import { withInstrumentChapters } from "./instrument-chapters.ts";
import { requireBrowserBuild } from "./browser-build.ts";
import { withPreviewServer } from "../../scripts/content/preview-server.ts";

await requireBrowserBuild();
const directory = await mkdtemp(join(tmpdir(), "il-content-browser-"));
// One server per Playwright worker on an assigned port, each with its own
// records file, all serving the same snapshot.
const count = Number(process.argv[2]);
const records = Array.from({ length: count }, (_, i) =>
  openRecords(join(directory, `records-${i}.sqlite`)),
);
let servers: Server[] = [];
let stopping = false;
const stopPreview = Promise.withResolvers<void>();
let previewTask: Promise<void> | undefined;
let previewURL: Promise<string> | undefined;

async function listen(server: Server) {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Test server has no TCP address");
  return address.port;
}

async function close() {
  if (stopping) return;
  stopping = true;
  await Promise.all(
    servers.map((server) => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    }),
  );
  stopPreview.resolve();
  await previewTask;
  for (const store of records) store.close();
  await rm(directory, { recursive: true, force: true });
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => void close().then(() => process.exit(0)));
try {
  const content = join(directory, "content");
  await cp(resolve("tests/fixtures/content"), content, { recursive: true });
  const instruments = join(content, "sites/instruments/content.json");
  await writeFile(
    instruments,
    JSON.stringify(
      withInstrumentChapters(JSON.parse(await readFile(instruments, "utf8"))),
    ),
  );
  const releases = join(directory, "releases");
  await publishSnapshot(releases, async (snapshot) =>
    writeSnapshot(
      snapshot,
      await buildSnapshot(content, {
        shelf: {
          materials: resolve("tests/fixtures/shelf"),
          cache: join(directory, "shelf-cache"),
        },
      }),
    ),
  );
  const ports: number[] = [];
  for (const store of records) {
    const server = createWebServer({
      records: store,
      snapshot: join(releases, "current"),
    });
    ports.push(await listen(server));
  }
  // The last port starts a single preview on demand. Its build lock is held
  // for the server lifetime, so every worker uses the same running preview.
  ports.push(
    await listen(
      createServer(async (_request, response) => {
        if (!previewURL) {
          const ready = Promise.withResolvers<string>();
          previewURL = ready.promise;
          previewTask = withPreviewServer(
            join(directory, "preview-build"),
            { entries: {}, uses: {} },
            [],
            async (url) => {
              ready.resolve(url);
              await stopPreview.promise;
            },
          ).catch(ready.reject);
        }
        try {
          response.end(await previewURL);
        } catch (error) {
          response.statusCode = 500;
          response.end(String(error));
        }
      }),
    ),
  );
  console.log(`Test server ports: ${ports.join(",")}`);
} catch (error) {
  console.error((error as Error).message);
  await close();
  process.exitCode = 1;
}
