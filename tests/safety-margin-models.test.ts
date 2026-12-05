import test from "node:test";
import assert from "node:assert/strict";
import { safety } from "../src/ui/models/organic-chemistry.ts";

const { safetyWindow, toMicromolar, aucRatio } = safety;

test("safety margin compares equivalent molar units and unbound exposure", () => {
  assert.equal(safetyWindow(10, "µM", 100, "nM"), 100);
  assert.equal(safetyWindow(0.01, "mM", 0.1, "µM"), 100);
  assert.equal(safetyWindow(10, "µM", 1, "µM"), 10);
  assert.equal(toMicromolar(1000, "nM"), 1);
});

test("invalid concentrations and unsupported mass units fail explicitly", () => {
  for (const value of [0, -1, NaN, Infinity]) {
    assert.throws(() => safetyWindow(value, "µM", 1, "µM"));
    assert.throws(() => safetyWindow(1, "µM", value, "µM"));
  }
  assert.throws(() => toMicromolar(1, "ng/mL"));
});

test("reversible inhibition respects clearance fraction and no-inhibitor limits", () => {
  assert.equal(aucRatio(0, 1, 0.8), 1);
  assert.equal(aucRatio(1, 1, 0), 1);
  assert.equal(aucRatio(1, 1, 1), 2);
  assert.ok(Math.abs(aucRatio(1, 1, 0.8) - 5 / 3) < 1e-12);
  assert.throws(() => aucRatio(1, 0, 0.8));
  assert.throws(() => aucRatio(1, 1, 1.1));
});

test("Bazett correction uses the RR interval in seconds", () => {
  assert.equal(safety.bazett(400, 1000), 400);
  assert.equal(safety.bazett(400, 250), 800);
  assert.throws(() => safety.bazett(0, 800));
  assert.throws(() => safety.bazett(400, -1));
});
