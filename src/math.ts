// Pure kinematics of the pulse (no DOM): coordinate mappings, timing, fade.
// Symbols follow DESIGN_SPEC.md: f, N, alpha, r, dt (= Delta t), sigma, tau.

/** Parameters defining one animated line. */
export interface ZiplineParams {
  /** Line start point, in the coordinate system of the target SVG. */
  x1: number;
  y1: number;
  /** Line end point. */
  x2: number;
  y2: number;
  /** Pulse width as a fraction of the line length, 0 < f < 1. */
  f: number;
  /** Wave cycles inside the pulse; must have a precomputed table. */
  N: number;
  /** Peak transverse amplitude as a fraction of the line length, > 0. */
  alpha: number;
  /** Phase velocity / group velocity. r < 1 makes the carrier slip backward. */
  r: number;
  /** Duration of the traversal in seconds, > 0. */
  dt: number;
}

/** Derived quantities that are fixed for the lifetime of one zipline. */
export interface Kinematics {
  /** Line length L. */
  L: number;
  /** Rotation of the local frame, degrees (for the SVG transform). */
  thetaDeg: number;
  /** Group velocity v_g = L (1 - f) / dt. */
  vg: number;
  /** Pulse length f L. */
  fL: number;
  /** Peak amplitude alpha L. */
  alphaL: number;
  /** Fade time t_f = f L / (2 v_g). */
  tf: number;
  /** d(tau)/dt = N (r - 1) (1 - f) / (f dt) — signed, so r < 1 runs tau backward. */
  tauRate: number;
  /** Traversal duration dt. */
  dt: number;
}

function checkFinite(params: ZiplineParams, keys: (keyof ZiplineParams)[]): void {
  for (const key of keys) {
    const value = params[key];
    if (typeof value !== "number" || !Number.isFinite(value)) {
      throw new Error(`zipline: parameter ${key} must be a finite number, got ${value}`);
    }
  }
}

/** Validate parameters, throwing a descriptive error on the first problem. */
export function validateParams(params: ZiplineParams): void {
  checkFinite(params, ["x1", "y1", "x2", "y2", "f", "N", "alpha", "r", "dt"]);
  const { x1, y1, x2, y2, f, N, alpha, dt } = params;
  if (x1 === x2 && y1 === y2) {
    throw new Error("zipline: line has zero length ((x1,y1) equals (x2,y2))");
  }
  if (!(f > 0 && f < 1)) {
    throw new Error(`zipline: f must satisfy 0 < f < 1, got ${f}`);
  }
  if (!(N > 0)) {
    throw new Error(`zipline: N must be > 0, got ${N}`);
  }
  if (!(alpha > 0)) {
    throw new Error(`zipline: alpha must be > 0, got ${alpha}`);
  }
  if (!(dt > 0)) {
    throw new Error(`zipline: dt must be > 0 (seconds), got ${dt}`);
  }
}

/** Compute the fixed derived quantities for a validated parameter set. */
export function makeKinematics(params: ZiplineParams): Kinematics {
  validateParams(params);
  const { x1, y1, x2, y2, f, N, alpha, r, dt } = params;
  const L = Math.hypot(x2 - x1, y2 - y1);
  const vg = (L * (1 - f)) / dt;
  return {
    L,
    thetaDeg: (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI,
    vg,
    fL: f * L,
    alphaL: alpha * L,
    tf: (f * L) / (2 * vg), // = f dt / (2 (1 - f))
    tauRate: (N * (r - 1) * (1 - f)) / (f * dt),
    dt,
  };
}

/** Pulse start s-(t) = v_g t (distance along the line). */
export function sMinus(k: Kinematics, t: number): number {
  return k.vg * t;
}

/** Pulse end s+(t) = v_g t + f L. */
export function sPlus(k: Kinematics, t: number): number {
  return k.vg * t + k.fL;
}

/** Normalized time tau(t), wrapped into [0, 1) using the period-1 periodicity. */
export function tauOf(k: Kinematics, t: number): number {
  const raw = k.tauRate * t;
  const wrapped = raw % 1;
  return wrapped < 0 ? wrapped + 1 : wrapped;
}

/**
 * Transverse amplitude A(t): linear fade over the initial and final t_f,
 * plateau at alpha L between. Written as a min() so the fade windows degrade
 * gracefully when they overlap (f >= 1/2 makes 2 t_f > dt; the pulse then
 * never reaches the full alpha L).
 */
export function amplitude(k: Kinematics, t: number): number {
  return k.alphaL * Math.max(0, Math.min(1, t / k.tf, (k.dt - t) / k.tf));
}

/** Map the co-moving coordinate sigma to distance s along the line at time t. */
export function sigmaToS(k: Kinematics, t: number, sigma: number): number {
  return k.vg * t + k.fL * (sigma + 0.5);
}
