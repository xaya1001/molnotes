import assert from "node:assert/strict";
import { test } from "node:test";
import {
  degradation,
  absoluteHalfLoss,
} from "../src/ui/models/biochemical-kinetics.ts";

test("teaching response has zero baseline, amplitude-relative half response and bounded saturation", () => {
  assert.equal(degradation(80, 10, 0), 0);
  assert.equal(degradation(80, 10, 10), 40);
  assert.equal(degradation(0, 10, 100), 0);
  assert.ok(degradation(80, 10, 1e6) < 80);
  assert.ok(degradation(80, 10, 1e6) > 79.99);
});

test("absolute 50 percent loss is unreachable for Dmax <= 50 and distinct from relative half response", () => {
  for (const dmax of [0, 40, 50])
    assert.equal(absoluteHalfLoss(dmax, 10), null);
  assert.equal(absoluteHalfLoss(100, 10), 10);
  const concentration = absoluteHalfLoss(80, 10);
  assert.ok(Math.abs(degradation(80, 10, concentration!) - 50) < 1e-10);
  assert.ok(concentration! > 10);
});
