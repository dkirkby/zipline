// Shared test utilities: the exact pulse formula and composite-Bezier evaluation.

/** Exact normalized pulse z(sigma, tau) = E(sigma) W(sigma, tau). */
export function exactZ(sigma: number, tau: number, N: number): number {
  const envelope = 0.5 * (1 + Math.cos(2 * Math.PI * sigma));
  return envelope * Math.sin(2 * Math.PI * (N * sigma - tau));
}

/**
 * Evaluate the composite Bezier (control points interleaved as written by
 * controlPointsAt) at co-moving coordinate |sigma| <= 1/2. Uses the uniform
 * sigma-breakpoints of the fit: segment j covers [-1/2 + j/M, -1/2 + (j+1)/M].
 */
export function evalCompositeZ(controlPoints: Float64Array, numSplines: number, sigma: number): number {
  const x = (sigma + 0.5) * numSplines;
  let j = Math.floor(x);
  if (j > numSplines - 1) j = numSplines - 1;
  if (j < 0) j = 0;
  const u = x - j;
  const v = 1 - u;
  const base = j * 8;
  return (
    v * v * v * controlPoints[base + 1]! +
    3 * v * v * u * controlPoints[base + 3]! +
    3 * v * u * u * controlPoints[base + 5]! +
    u * u * u * controlPoints[base + 7]!
  );
}

/** Deep-clone a JSON-compatible value (for mutating valid tables in tests). */
export function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}
