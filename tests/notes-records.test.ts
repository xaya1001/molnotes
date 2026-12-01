import assert from "node:assert/strict";
import test from "node:test";
import {
  loadReading,
  reading,
  retryReading,
  saveReading,
} from "../src/notes/records.ts";

test("retry saves opened and read events from before the first successful GET", async (t) => {
  const first = "/notes/sample/first";
  const second = "/notes/sample/second";
  const third = "/notes/sample/third";
  const server = {
    [first]: { opened: 100, read: false },
    [second]: { opened: 200, read: true },
    [third]: { opened: 300, read: false },
  };
  const calls: string[] = [];
  const fetch = t.mock.method(
    globalThis,
    "fetch",
    async (_path: string, options: RequestInit) => {
      calls.push(options.method ?? "GET");
      if (calls.length === 1) return new Response(null, { status: 503 });
      if (options.method !== "PUT")
        return Response.json(server, { headers: { etag: '"revision-1"' } });
      assert.equal(
        new Headers(options.headers).get("If-Match"),
        '"revision-1"',
      );
      assert.equal(typeof options.body, "string");
      return new Response(options.body, { headers: { etag: '"revision-2"' } });
    },
  );

  await loadReading();
  saveReading(first, { opened: 400 });
  saveReading(first, { read: true });
  saveReading(second, { opened: 500 });
  assert.deepEqual(calls, ["GET"]);

  await Promise.all([retryReading(), retryReading()]);
  assert.deepEqual(calls, ["GET", "GET", "PUT"]);
  const body = fetch.mock.calls[2].arguments[1]?.body;
  assert(typeof body === "string");
  assert.deepEqual(JSON.parse(body), {
    [first]: { opened: 400, read: true },
    [second]: { opened: 500, read: true },
    [third]: server[third],
  });
  assert.equal(reading[first].read, true);
});
