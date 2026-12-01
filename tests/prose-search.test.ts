import assert from "node:assert/strict";
import test from "node:test";
import { proseMatches } from "../src/ui/prose-search.ts";

test("each prose match has one group of highlight ranges across its text nodes", () => {
  assert.deepEqual(
    proseMatches(["A sa", "mple, SAMPLE and sa", "mple."], "sample"),
    [
      [
        { nodeIndex: 0, start: 2, end: 4 },
        { nodeIndex: 1, start: 0, end: 4 },
      ],
      [{ nodeIndex: 1, start: 6, end: 12 }],
      [
        { nodeIndex: 1, start: 17, end: 19 },
        { nodeIndex: 2, start: 0, end: 4 },
      ],
    ],
  );
});
