import test from "node:test";
import assert from "node:assert/strict";
import { fbddMath as m } from "../src/ui/models/medicinal-chemistry.ts";

const near = (
  actual: number,
  expected: number,
  tolerance: number,
  label: string,
) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}: ${actual} vs ${expected}`,
  );

test("copy-number tails and the reads needed match the closed forms", () => {
  const p = 971 / 66201;
  near(m.probAtLeast(1, 100, p), 1 - (1 - p) ** 100, 1e-12, "k=1");
  near(m.probAtLeast(4, 100, p), 0.0602, 0.0005, "k=4, 100 reads");
  assert.equal(m.probAtLeast(0, 10, p), 1);
  assert.equal(m.probAtLeast(4, 3, p), 0);
  const needed = m.readsNeeded(4, p, 0.95);
  assert.equal(needed, 527);
  assert.ok(m.probAtLeast(4, needed, p) >= 0.95);
  assert.ok(m.probAtLeast(4, needed - 1, p) < 0.95);
  assert.throws(() => m.probAtLeast(1, 10, 1.5), /0 到 1/);
});

test("concentrations print in the unit that keeps them readable", () => {
  assert.equal(m.formatMolar(2e-10), "200 pM");
  assert.equal(m.formatMolar(1.29e-6), "1.29 µM");
  assert.equal(m.formatMolar(0.3e-3), "300 µM");
  assert.equal(m.formatMolar(19e-9), "19 nM");
  assert.throws(() => m.formatMolar(0), /为正/);
});

test("enrichment and round projection use explicit counts", () => {
  assert.equal(m.enrichment(10, 1000, 10000), 100);
  const control = { copies: 100, reads: 10000, library: 1000000, rounds: 3 };
  assert.ok(Math.abs(m.shareAfterRounds(3, control) - 0.01) < 1e-12);
  assert.ok(m.shareAfterRounds(1, control) < m.shareAfterRounds(3, control));
  assert.throws(() => m.shareAfterRounds(4, control));
});

test("linking energy uses molar concentrations", () => {
  const cost = m.linkingCost(1e-3, 1e-4, 1e-6);
  assert.ok(Math.abs(cost.ideal - 1e-7) < 1e-20);
  assert.ok(Math.abs(cost.ratio - 10) < 1e-12);
  assert.ok(
    Math.abs(cost.energy - 0.001987204 * 298.15 * Math.log(10)) < 1e-10,
  );
});
