type SyncDocument = {
  notes: Record<string, string>;
  complete: string[];
  bookmarks: string[];
  reading: { opened: number; read: boolean };
  recent?: { opened: number };
  removedChapter?: boolean;
};
import test from "node:test";
import assert from "node:assert/strict";
import { mergeRecords, recordSync } from "../src/ui/record-sync.ts";

import { RECORD_VERSION, createRecordCodec } from "../src/contracts/records.ts";
import {
  loadSiteRecords,
  readSiteRecords,
  updateTopicSnapshot,
} from "../src/ui/site-records.ts";
import type { IndexedTopic } from "../shared/topic-index.ts";

function draftStorage(items = new Map<string, string>()) {
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  };
}
test("merges independent leaves, membership changes and intentional deletions", () => {
  const base = {
    complete: ["a"],
    bookmarks: ["a"],
    notes: { a: "old" },
    reading: { opened: 1, read: false },
  };
  const local = {
    ...base,
    complete: [],
    notes: {},
    reading: { opened: 2, read: false },
  };
  const remote = {
    ...base,
    complete: ["a", "b"],
    bookmarks: [],
    reading: { opened: 1, read: true },
  };
  assert.deepEqual(mergeRecords<unknown>(base, local, remote), {
    complete: ["b"],
    bookmarks: [],
    notes: {},
    reading: { opened: 2, read: true },
  });
  assert.throws(
    () =>
      mergeRecords<unknown>(
        { notes: { a: "old" } },
        { notes: { a: "mine" } },
        { notes: { a: "theirs" } },
      ),
    /conflict/,
  );
});

test("two clients merge through conditional HTTP, retain conflict input, and explicitly resolve against latest", async () => {
  const original = globalThis.fetch;
  let document = {
      notes: { a: "old" },
      complete: [],
      bookmarks: [],
      reading: { opened: 1, read: false },
    },
    version = 1;
  const writes: SyncDocument[] = [];
  globalThis.fetch = async (_, options: RequestInit = {}) => {
    if (options.method === "PUT") {
      writes.push(JSON.parse(String(options.body)));
      if (new Headers(options.headers).get("If-Match") !== `"${version}"`)
        return new Response("{}", { status: 412 });
      document = JSON.parse(String(options.body));
      version++;
    }
    return Response.json(document, { headers: { ETag: `"${version}"` } });
  };
  try {
    const a = recordSync<SyncDocument>("/records"),
      b = recordSync<SyncDocument>("/records");
    const av = await a.load(),
      bv = await b.load();
    av.reading.opened = 2;
    av.complete = ["a"];
    await a.save(av);
    bv.reading.read = true;
    bv.complete = ["b"];
    const merged = await b.save(bv);
    assert.deepEqual(merged.complete, ["b", "a"]);
    assert.deepEqual(merged.reading, { opened: 2, read: true });
    const c = recordSync<SyncDocument>("/records"),
      d = recordSync<SyncDocument>("/records");
    const cv = await c.load(),
      dv = await d.load();
    cv.notes.a = "theirs";
    await c.save(cv);
    dv.notes.a = "mine";
    await assert.rejects(d.save(dv), /conflict/);
    assert.equal(dv.notes.a, "mine");
    assert.equal(document.notes.a, "theirs");
    const e = recordSync<SyncDocument>("/records"),
      ev = await e.load();
    ev.bookmarks = ["b"];
    await e.save(ev);
    const resolved = await d.save(dv, true);
    assert.equal(resolved.notes.a, "mine");
    assert.deepEqual(resolved.bookmarks, ["b"]);
    assert.equal(writes.at(-1)!.notes.a, "mine");
  } finally {
    globalThis.fetch = original;
  }
});

test("deferred successful save retains pending input and unrelated merged fields before explicit conflict resolution", async () => {
  const original = globalThis.fetch;
  let remote: { notes: Record<string, string>; bookmarks: string[] } = {
      notes: { a: "old", b: "old" },
      bookmarks: [],
    },
    version = 1,
    release!: (value?: unknown) => void,
    entered!: (value?: unknown) => void;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const waiting = new Promise((resolve) => {
    entered = resolve;
  });
  let hold = true;
  globalThis.fetch = async (_, options: RequestInit = {}) => {
    if (options.method === "PUT") {
      if (new Headers(options.headers).get("If-Match") !== `"${version}"`)
        return new Response("{}", { status: 412 });
      remote = JSON.parse(String(options.body));
      version++;
      const result = Response.json(remote, {
        headers: { etag: `"${version}"` },
      });
      if (hold) {
        entered();
        await gate;
        hold = false;
      }
      return result;
    }
    return Response.json(remote, { headers: { etag: `"${version}"` } });
  };
  try {
    const sync = recordSync<{
      notes: Record<string, string>;
      bookmarks: string[];
      removedChapter?: boolean;
    }>("/records");
    let current = await sync.load();
    remote = { notes: { a: "remote", b: "remote unrelated" }, bookmarks: [] };
    version++;
    current.bookmarks = ["a"];
    const pending = sync.save(structuredClone(current), false, () =>
      structuredClone(current),
    );
    await waiting;
    current.notes.a = "typed during save";
    release();
    current = await pending;
    assert.deepEqual(current, {
      notes: { a: "typed during save", b: "remote unrelated" },
      bookmarks: ["a"],
    });
    assert.equal(sync.conflicted, true);
    await assert.rejects(sync.save(current), /conflict/);
    await sync.save(current, true);
    assert.equal(remote.notes.a, "typed during save");
    assert.equal(remote.notes.b, "remote unrelated");
  } finally {
    release();
    globalThis.fetch = original;
  }
});

test("a response rejected by the current content codec does not advance the client baseline", async () => {
  const original = globalThis.fetch;
  let version = 1,
    invalid = false,
    document = { notes: { a: "old" } };
  const conditions: string[] = [];
  globalThis.fetch = async (_, options: RequestInit = {}) => {
    if (options.method === "PUT") {
      conditions.push(new Headers(options.headers).get("If-Match")!);
      if (new Headers(options.headers).get("If-Match") !== `"${version}"`)
        return new Response("{}", { status: 412 });
      document = JSON.parse(String(options.body));
      version++;
    }
    return Response.json(
      invalid ? { ...document, removedChapter: true } : document,
      { headers: { etag: `"${version}"` } },
    );
  };
  try {
    const sync = recordSync<{
      notes: Record<string, string>;
      bookmarks: string[];
      removedChapter?: boolean;
    }>("/records", (value) => {
      if (value.removedChapter) throw new Error("content changed");
    });
    const local = await sync.load();
    local.notes.a = "local";
    invalid = true;
    await assert.rejects(sync.save(local), /content changed/);
    invalid = false;
    await sync.save(local);
    assert.deepEqual(conditions.slice(0, 2), ['"1"', '"1"']);
    assert.equal(document.notes.a, "local");
  } finally {
    globalThis.fetch = original;
  }
});

test("pending drafts survive reload, merge remote edits, and retain conflicts until explicit resolution", async () => {
  const items = new Map<string, string>();
  const storage = draftStorage(items);
  const original = globalThis.fetch;
  let remote: { notes: Record<string, string>; bookmarks: string[] } = {
      notes: { a: "old" },
      bookmarks: [],
    },
    version = 1;
  globalThis.fetch = async (_, options: RequestInit = {}) => {
    if (options.method === "PUT") {
      assert.equal(
        new Headers(options.headers).get("If-Match"),
        `"${version}"`,
      );
      remote = JSON.parse(String(options.body));
      version++;
    }
    return Response.json(remote, { headers: { ETag: `"${version}"` } });
  };
  try {
    const first = recordSync<{
      notes: Record<string, string>;
      bookmarks: string[];
      removedChapter?: boolean;
    }>("/records", undefined, storage);
    const local = await first.load();
    local.notes.a = "pending";
    first.stage(local);
    remote.bookmarks = ["b"];
    version++;
    const restored = recordSync<{
      notes: Record<string, string>;
      bookmarks: string[];
      removedChapter?: boolean;
    }>("/records", undefined, storage);
    const recovered = await restored.load();
    assert.deepEqual(recovered, { notes: { a: "pending" }, bookmarks: ["b"] });
    assert.equal(restored.pending, true);
    await restored.save(recovered);
    assert.equal(items.size, 0);
    recovered.notes.a = "local conflict";
    restored.stage(recovered);
    remote.notes.a = "remote conflict";
    version++;
    for (let i = 0; i < 2; i++) {
      const reload = recordSync<{
        notes: Record<string, string>;
        bookmarks: string[];
        removedChapter?: boolean;
      }>("/records", undefined, storage);
      const value = await reload.load();
      assert.equal(value.notes.a, "local conflict");
      assert.equal(reload.conflicted, true);
      await assert.rejects(reload.save(value), /conflict/);
      if (i === 1) await reload.save(value, true);
    }
    assert.equal(remote.notes.a, "local conflict");
    assert.equal(items.size, 0);
  } finally {
    globalThis.fetch = original;
  }
});

for (const when of ["before", "after"]) {
  test(`a reset survives a pending PUT committed ${when} the reload reads records`, async (t) => {
    let remote: { cells: Record<string, number>; bookmarks: string[] } = {
      cells: {},
      bookmarks: [],
    };
    let submitted: typeof remote | undefined;
    let revision = 0;
    const reply = Promise.withResolvers<Response>();
    t.mock.method(
      globalThis,
      "fetch",
      async (_url: string, init: RequestInit) => {
        if (init.method === "PUT") {
          if (new Headers(init.headers).get("If-Match") !== `"${revision}"`)
            return new Response(null, { status: 412 });
          const document = JSON.parse(String(init.body));
          if (!submitted) {
            submitted = document;
            return reply.promise;
          }
          remote = document;
          revision++;
        }
        return Response.json(remote, { headers: { ETag: `"${revision}"` } });
      },
    );

    const storage = draftStorage();
    const client = () =>
      recordSync<typeof remote>("/records", undefined, storage);
    const first = client();
    const current = await first.load();
    current.cells = { "a:x": 0, "b:y": 1 };
    const saving = first.save(structuredClone(current));
    delete current.cells["a:x"];
    first.stage(current);
    reply.reject(new TypeError("Page unloaded"));
    await assert.rejects(saving, /Page unloaded/);

    function commitWithRemoteBookmark() {
      assert.ok(submitted);
      remote = { ...submitted, bookmarks: ["other"] };
      revision++;
    }
    if (when === "before") commitWithRemoteBookmark();
    const restored = client();
    const draft = await restored.load();
    assert.deepEqual(draft.cells, { "b:y": 1 });
    if (when === "after") commitWithRemoteBookmark();
    await restored.save(draft);
    assert.deepEqual(remote, { cells: { "b:y": 1 }, bookmarks: ["other"] });
  });
}

test("the site reports unsupported saved records and summarizes the current topic state", async (t) => {
  const topic: IndexedTopic = {
    slug: "sample",
    title: "Sample",
    chapters: [{ id: "a", title: "A", number: 1, path: "/sites/sample/a" }],
    answerKey: {},
    exercises: [],
    problems: [],
  };
  const { empty } = createRecordCodec({
    chapterIds: ["a"],
    quiz: [],
    extras: {},
  });
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      topics: { sample: { ...empty(), version: RECORD_VERSION - 1 } },
      notes: {},
    }),
  );
  await loadSiteRecords();
  assert.equal(readSiteRecords([topic]).topics[0].state, "unreadable");

  updateTopicSnapshot(topic.slug, { ...empty(), complete: ["a"] });
  const { state, complete } = readSiteRecords([topic]).topics[0];
  assert.equal(state, "ok");
  assert.deepEqual(complete, ["a"]);
});
