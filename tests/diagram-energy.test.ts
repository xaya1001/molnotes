import test from "node:test";
import assert from "node:assert/strict";
import { defineEnergy } from "../src/ui/diagrams/energy.ts";

const points = ["0 A", "90 TS1", "−25 B"];
const path = (name: string, peak: number, extra = {}) => ({
  name,
  points: ["0 A", `${peak} TS1`, "-25 B"],
  ...extra,
});
test("energy normalizes paths, signed decimals, marks and their default labels", () => {
  const model = defineEnergy({
    points: ["0 A", "90.5 TS1", "−25.2 B"],
    rds: "TS1",
    scale: true,
    unit: "kcal/mol",
    axis: "自由能 G",
    marks: [
      { from: "A", to: "TS1" },
      { from: "A", to: "B" },
    ],
  });
  assert.deepEqual(model, {
    axis: "自由能 G",
    unit: "kcal/mol",
    scale: true,
    paths: [
      {
        focus: false,
        points: [
          { e: 0, text: "A" },
          { e: 90.5, text: "TS1" },
          { e: -25.2, text: "B" },
        ],
        rds: "TS1",
      },
    ],
    marks: [
      { from: { path: 0, index: 0 }, to: { path: 0, index: 1 }, text: "ΔG‡" },
      { from: { path: 0, index: 0 }, to: { path: 0, index: 2 }, text: "ΔG°" },
    ],
  });
  const comparison = defineEnergy({
    paths: [path("P", 90, { focus: true }), path("Q", 120)],
    marks: [{ from: "A", to: "TS1", path: "Q" }],
  });
  assert.equal(comparison.paths[0].focus, true);
  assert.deepEqual(comparison.marks[0].to, { path: 1, index: 1 });
  assert.equal(defineEnergy({ points }).scale, false);
});

test("energy rejects invalid paths, points, marks and display settings", () => {
  for (const input of [
    {},
    { points, paths: [] },
    { points, unknown: 1 },
    { paths: [path("P", 90, { extra: true }), path("Q", 100)] },
    { points, marks: [{ from: "A", to: "B", extra: true }] },
    { paths: [path("P", 90)] },
    { points: ["A", "90 TS1", "-25 B"] },
    { points: ["0 ", "90 TS1", "-25 B"] },
    { points: ["0 " + "点".repeat(21), "90 TS1", "-25 B"] },
    { points: ["0 A", "90 TS1"] },
    { points: ["0 A", "0 TS1", "-25 B"] },
    { points: ["0 A", "90 TS1", "-25 A"] },
    { paths: [{ points }, path("Q", 100)] },
    { paths: [path("P", 90), path("P", 100)] },
    {
      paths: [path("P", 90, { focus: true }), path("Q", 100, { focus: true })],
    },
    { paths: [path("P", 90), path("Q", 100)], rds: "TS1" },
    { points, focus: true },
    { points, rds: "A" },
    { points, marks: Array(4).fill({ from: "A", to: "B" }) },
    { points, marks: [{ from: "C", to: "B" }] },
    {
      paths: [path("P", 90), path("Q", 100)],
      marks: [{ from: "A", to: "TS1" }],
    },
    { points, marks: [{ from: "A", to: "A" }] },
    { points, marks: [{ from: "TS1", to: "B" }] },
    { points, unit: "J" },
    { paths: [path("P", 90), path("Q", 90)] },
    { points, scale: "true" },
    { points, axis: "能".repeat(9) },
  ]) {
    assert.throws(() => defineEnergy(input), Error, JSON.stringify(input));
  }
});
