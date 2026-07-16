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

export interface ParsedPath {
  /** The M command's point. */
  start: [number, number];
  /** One entry per C command: its three (x, y) control points. */
  curves: [number, number][][];
}

/** Parse a path `d` of the exact shape written by render.ts: M then C's. */
export function parsePathD(d: string): ParsedPath {
  const match = /^M([^C]+)((?:C.+)?)$/.exec(d);
  if (!match) throw new Error(`unexpected path data: ${d}`);
  const readPoints = (text: string): [number, number][] =>
    text
      .trim()
      .split(/\s+/)
      .map((pair) => {
        const [x, y] = pair.split(",").map(Number);
        if (x === undefined || y === undefined || Number.isNaN(x) || Number.isNaN(y)) {
          throw new Error(`unexpected point ${pair} in: ${d}`);
        }
        return [x, y];
      });
  const start = readPoints(match[1]!)[0]!;
  const curves = (match[2] ?? "")
    .split("C")
    .filter((part) => part.length > 0)
    .map(readPoints);
  return { start, curves };
}

/** The full displacement curve implied by a parsed path, as segment Beziers. */
export function pathToSegments(parsed: ParsedPath): [number, number][][] {
  const segments: [number, number][][] = [];
  let previous = parsed.start;
  for (const curve of parsed.curves) {
    if (curve.length !== 3) throw new Error(`C command with ${curve.length} points`);
    segments.push([previous, curve[0]!, curve[1]!, curve[2]!]);
    previous = curve[2]!;
  }
  return segments;
}

/** Evaluate one cubic Bezier segment at parameter u. */
export function evalBezier(segment: [number, number][], u: number): [number, number] {
  const v = 1 - u;
  const weights = [v * v * v, 3 * v * v * u, 3 * v * u * u, u * u * u];
  let x = 0;
  let y = 0;
  for (let i = 0; i < 4; i++) {
    x += weights[i]! * segment[i]![0];
    y += weights[i]! * segment[i]![1];
  }
  return [x, y];
}
