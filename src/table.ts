// Precomputed pulse tables: schema validation, the registry of supported N
// values, and keyframe interpolation of Bezier control points (including the
// tau > 1/2 symmetry mapping z(sigma, 1 - tau) = -z(-sigma, tau)).

import { bundledTables } from "./generated/tables.js";

/** One cubic Bezier segment: 4 control points of (sigma, z). */
export type Spline = readonly (readonly [number, number])[];

export interface PulseKeyframe {
  readonly tau: number;
  readonly splines: readonly Spline[];
}

/** Precomputed pulse shape for one value of N (schema in DESIGN_SPEC.md). */
export interface PulseTable {
  readonly N: number;
  readonly numKeyframes: number;
  readonly numSplines: number;
  readonly keyframes: readonly PulseKeyframe[];
}

const TAU_TOLERANCE = 1e-9;

function fail(context: string, message: string): never {
  throw new Error(`zipline: invalid pulse table${context}: ${message}`);
}

/**
 * Validate a parsed pulse-table JSON value, returning it typed. Throws if the
 * array lengths disagree with numKeyframes/numSplines, any control point is
 * malformed, or the tau values are not uniform over [0, 1/2] (uniformity is
 * required by the runtime's constant-time keyframe bracketing).
 */
export function validatePulseTable(json: unknown): PulseTable {
  if (typeof json !== "object" || json === null) {
    fail("", "expected an object");
  }
  const table = json as Record<string, unknown>;
  const { N, numKeyframes, numSplines, keyframes } = table;
  const context = typeof N === "number" ? ` (N=${N})` : "";
  if (typeof N !== "number" || !Number.isFinite(N) || N <= 0) {
    fail(context, `N must be a positive number, got ${N}`);
  }
  if (!Number.isInteger(numKeyframes) || (numKeyframes as number) < 2) {
    fail(context, `numKeyframes must be an integer >= 2, got ${numKeyframes}`);
  }
  if (!Number.isInteger(numSplines) || (numSplines as number) < 1) {
    fail(context, `numSplines must be an integer >= 1, got ${numSplines}`);
  }
  const K = numKeyframes as number;
  const M = numSplines as number;
  if (!Array.isArray(keyframes) || keyframes.length !== K) {
    fail(
      context,
      `expected numKeyframes=${K} keyframes, got ${Array.isArray(keyframes) ? keyframes.length : typeof keyframes}`
    );
  }
  for (let k = 0; k < K; k++) {
    const keyframe = keyframes[k] as Record<string, unknown>;
    if (typeof keyframe !== "object" || keyframe === null) {
      fail(context, `keyframe ${k} is not an object`);
    }
    const expectedTau = (0.5 * k) / (K - 1);
    const tau = keyframe.tau;
    if (typeof tau !== "number" || Math.abs(tau - expectedTau) > TAU_TOLERANCE) {
      fail(
        context,
        `keyframe ${k} tau=${tau}; expected uniform spacing over [0, 1/2] (tau=${expectedTau})`
      );
    }
    const splines = keyframe.splines;
    if (!Array.isArray(splines) || splines.length !== M) {
      fail(
        context,
        `keyframe ${k}: expected numSplines=${M} splines, got ${Array.isArray(splines) ? splines.length : typeof splines}`
      );
    }
    for (let s = 0; s < M; s++) {
      const spline = splines[s];
      if (!Array.isArray(spline) || spline.length !== 4) {
        fail(context, `keyframe ${k}, spline ${s}: expected 4 control points`);
      }
      for (let i = 0; i < 4; i++) {
        const point = spline[i];
        if (
          !Array.isArray(point) ||
          point.length !== 2 ||
          typeof point[0] !== "number" ||
          !Number.isFinite(point[0]) ||
          typeof point[1] !== "number" ||
          !Number.isFinite(point[1])
        ) {
          fail(
            context,
            `keyframe ${k}, spline ${s}, point ${i}: expected [sigma, z] finite numbers`
          );
        }
      }
    }
  }
  return json as unknown as PulseTable;
}

const registry = new Map<number, PulseTable>();
let seeded = false;

function ensureSeeded(): void {
  if (seeded) return;
  seeded = true;
  for (const json of bundledTables) {
    const table = validatePulseTable(json);
    registry.set(table.N, table);
  }
}

/**
 * Register a pulse table (e.g. produced by tools/precompute.py) so its N
 * becomes usable. Replaces any existing table for the same N.
 */
export function registerPulseTable(json: unknown): PulseTable {
  ensureSeeded();
  const table = validatePulseTable(json);
  registry.set(table.N, table);
  return table;
}

/** The N values that currently have a pulse table, in increasing order. */
export function listSupportedN(): number[] {
  ensureSeeded();
  return [...registry.keys()].sort((a, b) => a - b);
}

/** Look up the table for N, throwing a helpful error if it is not registered. */
export function getPulseTable(N: number): PulseTable {
  ensureSeeded();
  const table = registry.get(N);
  if (!table) {
    throw new Error(
      `zipline: no precomputed pulse table for N=${N}; available N: ${listSupportedN().join(", ")}. ` +
        `To add one, see "Adding a new N" in the README.`
    );
  }
  return table;
}

/** Scratch buffer sized for a table's control points ([x0,y0,x1,y1,...]). */
export function makeControlPointBuffer(table: PulseTable): Float64Array {
  return new Float64Array(table.numSplines * 4 * 2);
}

/**
 * Interpolate the Bezier control points at normalized time tau (any real;
 * wrapped into [0, 1)) into `out`, interleaved as [x, y] per control point,
 * 4 points per spline, splines in increasing-sigma order.
 *
 * For tau <= 1/2 this is linear interpolation between the bracketing
 * keyframes; for tau > 1/2 it interpolates at 1 - tau and applies the
 * symmetry mapping (reverse spline order, reverse points, negate both
 * coordinates). Allocation-free: safe to call once per animation frame.
 */
export function controlPointsAt(table: PulseTable, tau: number, out: Float64Array): void {
  const M = table.numSplines;
  const K = table.numKeyframes;
  if (out.length < M * 8) {
    throw new Error(`zipline: control-point buffer too small (${out.length} < ${M * 8})`);
  }
  let t = tau % 1;
  if (t < 0) t += 1;
  const sym = t > 0.5;
  const tEff = sym ? 1 - t : t;

  const x = (tEff / 0.5) * (K - 1);
  let k1 = Math.floor(x);
  if (k1 > K - 2) k1 = K - 2;
  const u = x - k1;
  const frameA = table.keyframes[k1]!.splines;
  const frameB = table.keyframes[k1 + 1]!.splines;

  for (let k = 0; k < M; k++) {
    const splineA = frameA[k]!;
    const splineB = frameB[k]!;
    for (let i = 0; i < 4; i++) {
      const a = splineA[i]!;
      const b = splineB[i]!;
      const px = a[0] + u * (b[0] - a[0]);
      const py = a[1] + u * (b[1] - a[1]);
      // Symmetry: spline k -> M-1-k, point i -> 3-i, (x, y) -> (-x, -y).
      const offset = sym ? ((M - 1 - k) * 4 + (3 - i)) * 2 : (k * 4 + i) * 2;
      out[offset] = sym ? -px : px;
      out[offset + 1] = sym ? -py : py;
    }
  }
}
