// End-to-end accuracy of the shipped tables through the runtime path:
// bundled JSON -> validation -> keyframe interpolation (+ symmetry) ->
// composite Bezier evaluation, compared against the exact pulse formula.
import { describe, expect, it } from "vitest";
import {
  controlPointsAt,
  getPulseTable,
  listSupportedN,
  makeControlPointBuffer,
} from "../src/table.js";
import { evalCompositeZ, exactZ } from "./helpers.js";

const MAX_ERROR = 1e-2;

describe("shipped-table accuracy vs the exact pulse", () => {
  for (const N of [1, 2.5, 5]) {
    it(`N=${N}: max |approx - exact| <= ${MAX_ERROR} over sigma x tau`, () => {
      const table = getPulseTable(N);
      const out = makeControlPointBuffer(table);
      let worst = 0;
      // tau spans the full period, exercising both branches of the symmetry.
      for (let it_ = 0; it_ <= 96; it_++) {
        const tau = it_ / 97; // avoids landing exactly on keyframes
        controlPointsAt(table, tau, out);
        for (let is = 0; is <= 200; is++) {
          const sigma = -0.5 + is / 200;
          const err = Math.abs(
            evalCompositeZ(out, table.numSplines, sigma) - exactZ(sigma, tau, N)
          );
          if (err > worst) worst = err;
        }
      }
      expect(worst).toBeLessThanOrEqual(MAX_ERROR);
    });
  }

  it("is continuous across the tau = 1/2 symmetry seam and the period boundary", () => {
    for (const N of listSupportedN()) {
      const table = getPulseTable(N);
      const below = makeControlPointBuffer(table);
      const above = makeControlPointBuffer(table);
      for (const [tauA, tauB] of [
        [0.5 - 1e-9, 0.5 + 1e-9],
        [1 - 1e-9, 1e-9],
      ] as [number, number][]) {
        controlPointsAt(table, tauA, below);
        controlPointsAt(table, tauB, above);
        for (let is = 0; is <= 50; is++) {
          const sigma = -0.5 + is / 50;
          expect(evalCompositeZ(above, table.numSplines, sigma)).toBeCloseTo(
            evalCompositeZ(below, table.numSplines, sigma),
            6
          );
        }
      }
    }
  });

  it("pins the pulse edges to zero displacement at every tau", () => {
    const table = getPulseTable(4);
    const out = makeControlPointBuffer(table);
    for (const tau of [0, 0.13, 0.5, 0.61, 0.99]) {
      controlPointsAt(table, tau, out);
      expect(evalCompositeZ(out, table.numSplines, -0.5)).toBeCloseTo(0, 6);
      expect(evalCompositeZ(out, table.numSplines, 0.5)).toBeCloseTo(0, 6);
    }
  });
});
