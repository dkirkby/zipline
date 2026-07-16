import { describe, expect, it } from "vitest";
import {
  controlPointsAt,
  getPulseTable,
  listSupportedN,
  makeControlPointBuffer,
  registerPulseTable,
  validatePulseTable,
  type PulseTable,
} from "../src/table.js";
import { clone } from "./helpers.js";

/** A minimal structurally valid table: K=3 keyframes, M=2 splines. */
function tinyTable(): Record<string, unknown> {
  const splines = () => [
    [
      [-0.5, 0.0],
      [-0.25, 0.1],
      [-0.25, 0.2],
      [0.0, 0.0],
    ],
    [
      [0.0, 0.0],
      [0.25, -0.2],
      [0.25, -0.1],
      [0.5, 0.0],
    ],
  ];
  return {
    N: 99,
    numKeyframes: 3,
    numSplines: 2,
    keyframes: [
      { tau: 0.0, splines: splines() },
      { tau: 0.25, splines: splines() },
      { tau: 0.5, splines: splines() },
    ],
  };
}

describe("validatePulseTable", () => {
  it("accepts a well-formed table", () => {
    expect(() => validatePulseTable(tinyTable())).not.toThrow();
  });

  it("rejects a keyframe count mismatch", () => {
    const bad = tinyTable();
    (bad.keyframes as unknown[]).pop();
    expect(() => validatePulseTable(bad)).toThrow(/numKeyframes=3 keyframes, got 2/);
  });

  it("rejects a spline count mismatch", () => {
    const bad = tinyTable();
    ((bad.keyframes as { splines: unknown[] }[])[1]!.splines as unknown[]).pop();
    expect(() => validatePulseTable(bad)).toThrow(/numSplines=2 splines, got 1/);
  });

  it("rejects a spline without exactly 4 control points", () => {
    const bad = tinyTable();
    ((bad.keyframes as { splines: unknown[][] }[])[0]!.splines[0] as unknown[]).pop();
    expect(() => validatePulseTable(bad)).toThrow(/expected 4 control points/);
  });

  it("rejects a malformed control point", () => {
    const bad = tinyTable();
    (bad.keyframes as { splines: unknown[][][] }[])[2]!.splines[1]![3] = [0.5, "oops"];
    expect(() => validatePulseTable(bad)).toThrow(/expected \[sigma, z\] finite numbers/);
  });

  it("rejects non-uniform or unpinned tau values", () => {
    const bad = tinyTable();
    (bad.keyframes as { tau: number }[])[1]!.tau = 0.3;
    expect(() => validatePulseTable(bad)).toThrow(/uniform spacing/);

    const bad2 = tinyTable();
    (bad2.keyframes as { tau: number }[])[2]!.tau = 0.4;
    expect(() => validatePulseTable(bad2)).toThrow(/uniform spacing/);
  });

  it("rejects non-objects and bad headers", () => {
    expect(() => validatePulseTable(null)).toThrow(/expected an object/);
    expect(() => validatePulseTable({ ...tinyTable(), N: -1 })).toThrow(/N must be/);
    expect(() => validatePulseTable({ ...tinyTable(), numKeyframes: 1.5 })).toThrow(
      /numKeyframes/
    );
  });
});

describe("registry", () => {
  it("ships tables for the documented N values", () => {
    expect(listSupportedN()).toEqual([1, 1.5, 2, 2.5, 3, 4, 5]);
  });

  it("throws a helpful error for an unknown N", () => {
    expect(() => getPulseTable(3.5)).toThrow(/no precomputed pulse table for N=3\.5/);
    expect(() => getPulseTable(3.5)).toThrow(/1, 1\.5, 2, 2\.5, 3, 4, 5/);
    expect(() => getPulseTable(3.5)).toThrow(/Adding a new N/);
  });

  it("registerPulseTable makes a new N available", () => {
    registerPulseTable(tinyTable());
    expect(listSupportedN()).toContain(99);
    expect(getPulseTable(99).numSplines).toBe(2);
  });

  it("rejects invalid tables at registration", () => {
    expect(() => registerPulseTable({ N: 7 })).toThrow(/invalid pulse table/);
    expect(listSupportedN()).not.toContain(7);
  });
});

describe("controlPointsAt", () => {
  const table = getPulseTable(2.5);
  const out = makeControlPointBuffer(table);
  const M = table.numSplines;
  const K = table.numKeyframes;

  function pointFromBuffer(buffer: Float64Array, spline: number, i: number): [number, number] {
    const offset = (spline * 4 + i) * 2;
    return [buffer[offset]!, buffer[offset + 1]!];
  }

  it("reproduces keyframe control points exactly at keyframe taus", () => {
    for (const k of [0, 1, Math.floor(K / 2), K - 1]) {
      const tau = (0.5 * k) / (K - 1);
      controlPointsAt(table, tau, out);
      for (let s = 0; s < M; s++) {
        for (let i = 0; i < 4; i++) {
          const expected = table.keyframes[k]!.splines[s]![i]!;
          const actual = pointFromBuffer(out, s, i);
          expect(actual[0]).toBeCloseTo(expected[0], 12);
          expect(actual[1]).toBeCloseTo(expected[1], 12);
        }
      }
    }
  });

  it("linearly interpolates between bracketing keyframes", () => {
    const h = 0.5 / (K - 1);
    const tau = 2.4 * h; // 40% of the way from keyframe 2 to keyframe 3
    controlPointsAt(table, tau, out);
    for (const s of [0, Math.floor(M / 2), M - 1]) {
      for (let i = 0; i < 4; i++) {
        const a = table.keyframes[2]!.splines[s]![i]!;
        const b = table.keyframes[3]!.splines[s]![i]!;
        const actual = pointFromBuffer(out, s, i);
        expect(actual[0]).toBeCloseTo(a[0] + 0.4 * (b[0] - a[0]), 10);
        expect(actual[1]).toBeCloseTo(a[1] + 0.4 * (b[1] - a[1]), 10);
      }
    }
  });

  it("applies the symmetry mapping for tau > 1/2", () => {
    const tau = 0.7;
    const mirrored = makeControlPointBuffer(table);
    controlPointsAt(table, tau, out);
    controlPointsAt(table, 1 - tau, mirrored);
    for (let s = 0; s < M; s++) {
      for (let i = 0; i < 4; i++) {
        const direct = pointFromBuffer(out, s, i);
        const source = pointFromBuffer(mirrored, M - 1 - s, 3 - i);
        expect(direct[0]).toBeCloseTo(-source[0], 12);
        expect(direct[1]).toBeCloseTo(-source[1], 12);
      }
    }
  });

  it("wraps tau outside [0, 1) using the period-1 periodicity", () => {
    const reference = makeControlPointBuffer(table);
    controlPointsAt(table, 0.3, reference);
    for (const tau of [1.3, -0.7, 2.3]) {
      // The % 1 wrap costs an ulp (1.3 % 1 !== 0.3), so compare with tolerance.
      controlPointsAt(table, tau, out);
      for (let i = 0; i < out.length; i++) {
        expect(out[i]!).toBeCloseTo(reference[i]!, 12);
      }
    }
  });

  it("keeps sigma-breakpoints uniform in both branches", () => {
    for (const tau of [0.2, 0.8]) {
      controlPointsAt(table, tau, out);
      for (let s = 0; s < M; s++) {
        const [x0] = pointFromBuffer(out, s, 0);
        const [x3] = pointFromBuffer(out, s, 3);
        expect(x0).toBeCloseTo(-0.5 + s / M, 5);
        expect(x3).toBeCloseTo(-0.5 + (s + 1) / M, 5);
      }
    }
  });

  it("rejects a too-small output buffer", () => {
    expect(() => controlPointsAt(table, 0.1, new Float64Array(4))).toThrow(/buffer too small/);
  });
});

describe("table immutability under use", () => {
  it("controlPointsAt does not mutate the table", () => {
    const table = getPulseTable(1);
    const before = clone(table);
    const out = makeControlPointBuffer(table);
    for (const tau of [0, 0.24, 0.5, 0.51, 0.87]) controlPointsAt(table, tau, out);
    expect(table).toEqual(before);
  });
});
