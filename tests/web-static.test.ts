import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import {
  mkdir,
  mkdtemp,
  writeFile,
  rm,
  rename,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWebServer } from "../server/web/web.ts";
import { contentType, sha256 } from "../shared/assets.ts";
import { openRecords } from "../server/web/records.ts";
import { figureViewKey } from "../shared/chemical-library/views.ts";
import {
  wideFigure,
  wideRender,
  wideSvg,
} from "./helpers/responsive-figure.ts";

/** Writes a snapshot directory `name` under `root` from table rows and files. */
async function snapshot(
  root: string,
  name: string,
  data = {},
  files: Record<string, Buffer> = {},
) {
  const directory = join(root, name);
  await mkdir(directory, { recursive: true });
  const assets: unknown[] = [];
  for (const [key, bytes] of Object.entries(files)) {
    const scope = key.startsWith("library/")
      ? "library"
      : key.split("/").slice(0, 2).join("/");
    const path = key.slice(scope.length + 1);
    await mkdir(join(directory, "files", scope, path, ".."), {
      recursive: true,
    });
    await writeFile(join(directory, "files", key), bytes);
    assets.push({
      scope,
      path,
      sha256: sha256(bytes),
      size: bytes.length,
      content_type: contentType(path),
    });
  }
  await writeFile(
    join(directory, "snapshot.json"),
    JSON.stringify({
      format: 1,
      commit: "0".repeat(40),
      builtAt: "2026-01-01T00:00:00.000Z",
      topics: [],
      directories: [],
      notes: [],
      glossary: [],
      registry: null,
      assets,
      ...data,
    }),
  );
}
async function point(root: string, name: string) {
  await symlink(name, join(root, "next"));
  await rename(join(root, "next"), join(root, "current"));
}
async function listen(server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
async function stop(server: Server) {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
}

test("static WebAssembly supports streaming with the wasm MIME type", async () => {
  const dist = await mkdtemp(join(tmpdir(), "il-wasm-test-"));
  const bytes = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]);
  const server = createWebServer({ records: openRecords(":memory:"), dist });
  try {
    await writeFile(join(dist, "RDKit.wasm"), bytes);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/RDKit.wasm`;
    for (const method of ["GET", "HEAD"]) {
      const response = await fetch(url, { method });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-type"), "application/wasm");
      assert.deepEqual(
        Buffer.from(await response.arrayBuffer()),
        method === "GET" ? bytes : Buffer.alloc(0),
      );
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await rm(dist, { recursive: true, force: true });
  }
});

test("asset HTTP methods, byte ranges, validators and aborted streams", async () => {
  const root = await mkdtemp(join(tmpdir(), "il-hardening-http-"));
  const bytes = Buffer.alloc(2_000_000, 65);
  bytes.write("0123456789");
  await snapshot(root, "one", {}, { "sites/test/static/movie.mp4": bytes });
  await point(root, "one");
  const server = createWebServer({
    records: openRecords(":memory:"),
    snapshot: join(root, "current"),
  });
  const url = (await listen(server)) + "/sites/test/static/movie.mp4";
  const tag = `"${sha256(bytes)}"`;
  try {
    const post = await fetch(url, { method: "POST" });
    assert.equal(post.status, 405);
    const head = await fetch(url, {
      method: "HEAD",
      headers: { Range: "bytes=0-3" },
    });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("content-length"), String(bytes.length));
    assert.equal(head.headers.get("content-type"), "video/mp4");
    assert.equal(head.headers.get("etag"), tag);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    for (const [range, start, end] of [
      ["bytes=1-3", 1, 3],
      ["bytes=1999997-", 1999997, 1999999],
      ["bytes=-4", 1999996, 1999999],
    ] satisfies [string, number, number][]) {
      const response = await fetch(url, {
        headers: { Range: range, "If-Range": tag },
      });
      assert.equal(response.status, 206);
      assert.equal(
        response.headers.get("content-range"),
        `bytes ${start}-${end}/${bytes.length}`,
      );
      assert.deepEqual(
        Buffer.from(await response.arrayBuffer()),
        bytes.subarray(start, end + 1),
      );
    }
    const invalid = await fetch(url, { headers: { Range: "bytes=2000000-" } });
    assert.equal(invalid.status, 416);
    assert.equal(
      invalid.headers.get("content-range"),
      `bytes */${bytes.length}`,
    );
    for (const headers of [
      { Range: "bytes=1-3", "If-Range": '"old"' },
      { Range: "bytes=1-3,7-8" },
      { Range: "nonsense" },
    ] as Record<string, string>[]) {
      const response = await fetch(url, { headers });
      assert.equal(response.status, 200);
      assert.equal((await response.arrayBuffer()).byteLength, bytes.length);
    }
    assert.equal(
      (await fetch(url, { headers: { "If-None-Match": `W/${tag}` } })).status,
      304,
    );
    const controller = new AbortController();
    const response = await fetch(url, { signal: controller.signal });
    const reader = response.body!.getReader();
    await reader.read();
    controller.abort();
    await reader.cancel().catch(() => {});
    const after = await fetch(url, { headers: { Range: "bytes=0-9" } });
    assert.equal(await after.text(), "0123456789");
    // Only files the snapshot lists are served.
    await writeFile(join(root, "one/files/sites/test/static/extra.mp4"), "x");
    assert.equal((await fetch(url.replace("movie", "extra"))).status, 404);
  } finally {
    await stop(server);
    await rm(root, { recursive: true, force: true });
  }
});

test("content-addressed SVG negotiates full GETs and revalidates the selected representation", async () => {
  const root = await mkdtemp(join(tmpdir(), "svg-http-"));
  const bytes = Buffer.from(`<svg>${"<path/>".repeat(1000)}</svg>`);
  const hash = sha256(bytes);
  const path = `library/assets/${hash}.svg`;
  const alias = `notes/test/assets/${"0".repeat(64)}.svg`;
  await snapshot(root, "one", {}, { [path]: bytes, [alias]: bytes });
  const server = createWebServer({
    records: openRecords(":memory:"),
    snapshot: join(root, "one"),
  });
  const base = await listen(server);
  const get = (accept: string, headers = {}, method = "GET") =>
    fetch(`${base}/${path}`, {
      method,
      headers: { "Accept-Encoding": accept, ...headers },
    });
  try {
    const tags = new Map<string | null, string>();
    for (const [accept, encoding] of [
      ["identity", null],
      ["gzip, br", "br"],
      ["br;q=0, gzip", "gzip"],
    ] as const) {
      const response = await get(accept);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("content-encoding"), encoding);
      assert.equal(response.headers.get("content-type"), "image/svg+xml");
      assert.equal(response.headers.get("cache-control"), "no-cache");
      assert.equal(response.headers.get("vary"), "Accept-Encoding");
      assert.deepEqual(Buffer.from(await response.arrayBuffer()), bytes);
      const tag = response.headers.get("etag")!;
      assert.match(tag, /^".+"$/);
      const cached = await get(accept, {
        "If-None-Match": `"stale", W/${tag}`,
      });
      assert.equal(cached.status, 304);
      assert.equal(cached.headers.get("etag"), tag);
      assert.equal(cached.headers.get("vary"), "Accept-Encoding");
      assert.equal((await cached.arrayBuffer()).byteLength, 0);
      if (encoding) {
        const stale = await get(accept, { "If-None-Match": `"${hash}"` });
        assert.equal(stale.status, 200);
        assert.deepEqual(Buffer.from(await stale.arrayBuffer()), bytes);
      }
      tags.set(encoding, tag);
    }
    assert.equal(new Set(tags.values()).size, 3);
    for (const [accept, encoding] of [
      ["br;q=0.1, GZIP;q=0.8", "gzip"],
      ["br;q=0, *;q=1", "gzip"],
      ["identity;q=1, br;q=0.5", null],
    ] as const) {
      const revalidated = await get(accept, {
        "If-None-Match": tags.get(encoding),
      });
      assert.equal(revalidated.status, 304);
    }
    assert.equal((await get("*;q=0")).status, 406);
    const head = await get("br", { Range: "bytes=1-3" }, "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.headers.get("etag"), `"${hash}"`);
    assert.equal(head.headers.get("content-length"), String(bytes.length));
    assert.equal(head.headers.get("content-encoding"), null);
    assert.equal((await head.arrayBuffer()).byteLength, 0);
    const range = await get("br", {
      Range: "bytes=1-3",
      "If-Range": `"${hash}"`,
    });
    assert.equal(range.status, 206);
    assert.equal(
      range.headers.get("content-range"),
      `bytes 1-3/${bytes.length}`,
    );
    assert.equal(range.headers.get("content-encoding"), null);
    assert.deepEqual(
      Buffer.from(await range.arrayBuffer()),
      bytes.subarray(1, 4),
    );
    const mismatch = await get("gzip", {
      Range: "bytes=1-3",
      "If-Range": tags.get("gzip"),
    });
    assert.equal(mismatch.status, 200);
    assert.equal(mismatch.headers.get("content-encoding"), null);
    assert.deepEqual(Buffer.from(await mismatch.arrayBuffer()), bytes);
    const mutable = await fetch(`${base}/${alias}`, {
      headers: { "Accept-Encoding": "br" },
    });
    assert.equal(mutable.headers.get("content-encoding"), null);
    assert.deepEqual(Buffer.from(await mutable.arrayBuffer()), bytes);
  } finally {
    await stop(server);
    await rm(root, { recursive: true, force: true });
  }
});

test("reader pages use responsive dimensions stored in the snapshot", async () => {
  const root = await mkdtemp(join(tmpdir(), "svg-layout-"));
  const reference = { ref: wideFigure.id };
  const key = figureViewKey(reference);
  const compiled = { html: "", diagrams: [{ kind: "library", reference }] };
  const cardPlans = [
    {
      width: 640,
      natural: 560,
      height: 160,
      rows: 1,
      scale: 1,
      oversizedFrame: false,
    },
    {
      width: 390,
      natural: 680,
      height: 320,
      rows: 2,
      scale: 0.75,
      oversizedFrame: true,
    },
  ];
  await snapshot(
    root,
    "one",
    {
      notes: [{ dir: "example", slug: "page", compiled }],
      library: {
        entries: { [reference.ref]: wideFigure },
        renders: { [key]: { ...wideRender, cardPlans } },
        uses: {},
      },
    },
    { [wideRender.asset.slice(1)]: wideSvg },
  );
  const server = createWebServer({
    records: openRecords(":memory:"),
    snapshot: join(root, "one"),
  });
  try {
    const page = await fetch(
      (await listen(server)) + "/api/notes/example/page",
    );
    const { library } = await page.json();
    assert.deepEqual(library.renders[key].cardPlans, cardPlans);
  } finally {
    await stop(server);
    await rm(root, { recursive: true, force: true });
  }
});

test("a new snapshot target is served from the next request; a broken one keeps the previous", async () => {
  const root = await mkdtemp(join(tmpdir(), "il-snapshot-switch-"));
  const directory = (title: string) => ({
    directories: [
      {
        dir: "book",
        metadata: { title, order: 1, intro: "" },
        citations: {},
        compiled: {
          slug: "book",
          path: "/notes/book/",
          title,
          order: 1,
          html: "",
        },
      },
    ],
  });
  const errors: string[] = [];
  const error = console.error;
  console.error = (message: string) => errors.push(message);
  const server = createWebServer({
    records: openRecords(":memory:"),
    snapshot: join(root, "current"),
  });
  const base = await listen(server);
  const title = async () =>
    (await (await fetch(base + "/api/notes")).json()).directories[0].title;
  try {
    assert.equal((await fetch(base + "/healthz")).status, 503);
    assert.equal((await fetch(base + "/api/notes")).status, 503);
    await mkdir(join(root, "empty"));
    await point(root, "empty");
    assert.equal((await fetch(base + "/healthz")).status, 503);
    await snapshot(root, "one", directory("First"));
    await point(root, "one");
    assert.equal((await fetch(base + "/healthz")).status, 200);
    assert.equal(await title(), "First");
    await snapshot(root, "two", directory("Second"));
    await point(root, "two");
    assert.equal(await title(), "Second");
    await mkdir(join(root, "broken"));
    await writeFile(join(root, "broken/snapshot.json"), "{");
    await point(root, "broken");
    assert.equal(await title(), "Second");
    assert.equal(await title(), "Second");
    assert.equal((await fetch(base + "/healthz")).status, 200);
    assert.equal(errors.filter((e) => e.includes("broken")).length, 1);
    await point(root, "one");
    assert.equal(await title(), "First");
  } finally {
    console.error = error;
    await stop(server);
    await rm(root, { recursive: true, force: true });
  }
});

test("notebook metadata leaves out bodies and is built once per snapshot", async () => {
  const root = await mkdtemp(join(tmpdir(), "il-notebook-cache-"));
  await snapshot(root, "one", {
    directories: [
      {
        dir: "book",
        metadata: { title: "Book", order: 1, intro: "" },
        citations: {},
        compiled: {
          slug: "book",
          path: "/notes/book/",
          title: "Book",
          summary: "Summary",
          order: 1,
          html: "<p>intro</p>",
        },
      },
    ],
    notes: [
      {
        dir: "book",
        slug: "one",
        author: false,
        source: "",
        compiled: {
          slug: "one",
          directory: "book",
          path: "/notes/book/one",
          title: "One",
          summary: "Summary",
          order: 1,
          html: "<p>body</p>",
        },
      },
    ],
  });
  await point(root, "one");
  const events: { stage: string }[] = [];
  const timings = process.env.MOLNOTES_TIMINGS;
  const error = console.error;
  process.env.MOLNOTES_TIMINGS = "1";
  console.error = (line: string) => events.push(JSON.parse(line));
  const server = createWebServer({
    records: openRecords(":memory:"),
    snapshot: join(root, "current"),
  });
  const base = await listen(server);
  try {
    for (let i = 0; i < 2; i++) {
      const response = await fetch(base + "/api/notes");
      assert.equal(response.status, 200);
      const notebook = await response.json();
      assert.equal(notebook.notes[0].path, "/notes/book/one");
      assert.ok(!("html" in notebook.notes[0]));
      assert.ok(!("html" in notebook.directories[0]));
    }
    assert.deepEqual(
      events.map((e) => e.stage),
      ["query.build.notebook"],
    );
  } finally {
    console.error = error;
    if (timings === undefined) delete process.env.MOLNOTES_TIMINGS;
    else process.env.MOLNOTES_TIMINGS = timings;
    await stop(server);
    await rm(root, { recursive: true, force: true });
  }
});

test("aborted asset reads survive forced garbage collection without abandoned handles", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const root = await mkdtemp(join(tmpdir(), "il-asset-gc-"));
  const bytes = Buffer.alloc(4_000_000, 65);
  bytes.write("0123456789");
  await snapshot(root, "one", {}, { "sites/test/static/movie.mp4": bytes });
  try {
    const { stderr } = await promisify(execFile)(
      process.execPath,
      [
        "--expose-gc",
        new URL("./helpers/asset-handle-gc.ts", import.meta.url).pathname,
        join(root, "one"),
      ],
      { timeout: 30000 },
    );
    assert.doesNotMatch(
      stderr,
      /FileHandle object was closed|Closing file descriptor.*garbage collection/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
